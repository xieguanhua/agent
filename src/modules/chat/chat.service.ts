import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { KeyStatus, LlmKey, MessageRole } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError } from 'axios';
import { Readable } from 'stream';
import { PrismaService } from 'nestjs-prisma';
import { GatewayException } from '../../common/errors/gateway.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { ConversationsService } from '../conversations/conversations.service';
import { InfraService } from '../infra/infra.service';
import { MetricsService } from '../infra/metrics.service';
import { KeysService } from '../keys/keys.service';
import { ChatCompletionsDto } from './dto/chat-completions.dto';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly conversationsService: ConversationsService,
    private readonly keysService: KeysService,
    private readonly prisma: PrismaService,
    private readonly infraService: InfraService,
    private readonly metricsService: MetricsService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * 处理聊天请求：加载上下文、触发摘要、选 key、调用上游、写回消息。
   */
  async complete(dto: ChatCompletionsDto, requestId: string) {
    const startedAt = Date.now();
    const conversationId = dto.conversation_id || this.infraService.newRequestId();
    await this.conversationsService.createConversation(conversationId, {});

    const mergedMessages = await this.buildContextMessages(conversationId, dto.messages);
    const provider = this.resolveProvider(dto.model, dto.provider);
    const { assistantContent, selectedKey } = await this.executeWithKeyFailover({
      provider,
      model: dto.model,
      conversationId,
      requestId,
      invokeUpstream: (apiKey) =>
        this.requestUpstreamWithRetry({
          provider,
          model: dto.model,
          apiKey,
          messages: mergedMessages,
        }),
    });
    await this.persistConversationMessages(
      conversationId,
      dto.messages,
      assistantContent,
      dto.model,
      provider,
    );

    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        stickyKeyId: selectedKey.id,
      },
    });

    const latencyMs = Date.now() - startedAt;
    await this.prisma.usageLog.create({
      data: {
        requestId,
        conversationId,
        keyId: selectedKey.id,
        provider,
        model: dto.model,
        promptTokens: this.roughTokenCount(JSON.stringify(mergedMessages)),
        completionTokens: this.roughTokenCount(assistantContent),
        totalTokens:
          this.roughTokenCount(JSON.stringify(mergedMessages)) +
          this.roughTokenCount(assistantContent),
        latencyMs,
        statusCode: 200,
        degraded: false,
      },
    });

    this.metricsService.incRequest(provider, 'success');
    this.metricsService.observeLatency(provider, latencyMs);

    return {
      id: requestId,
      object: 'chat.completion',
      conversation_id: conversationId,
      model: dto.model,
      choices: [{ index: 0, message: { role: 'assistant', content: assistantContent } }],
    };
  }

  /**
   * 真流式补全：直接消费上游增量并透传给前端，同时在结束后持久化会话消息。
   */
  async streamComplete(
    dto: ChatCompletionsDto,
    requestId: string,
    onSsePayload: (payload: string) => void,
  ) {
    const startedAt = Date.now();
    const conversationId = dto.conversation_id || this.infraService.newRequestId();
    await this.conversationsService.createConversation(conversationId, {});

    const mergedMessages = await this.buildContextMessages(conversationId, dto.messages);
    const provider = this.resolveProvider(dto.model, dto.provider);
    const { assistantContent, selectedKey } = await this.executeWithKeyFailover({
      provider,
      model: dto.model,
      conversationId,
      requestId,
      invokeUpstream: (apiKey) =>
        this.requestUpstreamStreamWithRetry({
          provider,
          model: dto.model,
          apiKey,
          messages: mergedMessages,
          onSsePayload,
        }),
    });
    const latencyMs = Date.now() - startedAt;
    // 流结束后将持久化与计费写入放到异步任务，避免阻塞当前 SSE 请求收尾。
    setImmediate(() => {
      void this.finalizeStreamCompletion({
        requestId,
        conversationId,
        provider,
        model: dto.model,
        mergedMessages,
        incomingMessages: dto.messages,
        assistantContent,
        keyId: selectedKey.id,
        latencyMs,
      });
    });

    return {
      id: requestId,
      object: 'chat.completion',
      conversation_id: conversationId,
      model: dto.model,
      choices: [{ index: 0, message: { role: 'assistant', content: assistantContent } }],
    };
  }

  /**
   * 单次请求内执行 key 级故障转移：失败 key 先冷却/禁用，再切换下一把可用 key。
   */
  private async executeWithKeyFailover(params: {
    provider: string;
    model: string;
    conversationId: string;
    requestId: string;
    invokeUpstream: (apiKey: string) => Promise<string>;
  }): Promise<{ assistantContent: string; selectedKey: LlmKey }> {
    const attemptedKeyIds: string[] = [];
    let failoverCount = 0;
    let lastRetryableError:
      | { code: ErrorCode; message: string; httpStatus: HttpStatus; statusCode: number }
      | null = null;

    while (true) {
      let selectedKey: LlmKey;
      try {
        selectedKey = await this.keysService.selectKey(
          params.provider,
          failoverCount === 0 ? params.conversationId : undefined,
          attemptedKeyIds,
        );
      } catch (error) {
        if (
          error instanceof GatewayException &&
          (error.getResponse() as { error?: { code?: ErrorCode } })?.error?.code ===
            ErrorCode.KEY_UNAVAILABLE &&
          lastRetryableError
        ) {
          this.metricsService.incError(lastRetryableError.code);
          throw new GatewayException(
            lastRetryableError.code,
            lastRetryableError.message,
            lastRetryableError.httpStatus,
            params.requestId,
          );
        }
        throw error;
      }

      attemptedKeyIds.push(selectedKey.id);
      const apiKey = this.infraService.decryptSecret(selectedKey.apiKeyCipher);
      try {
        const assistantContent = await params.invokeUpstream(apiKey);
        return { assistantContent, selectedKey };
      } catch (error) {
        const normalized = this.normalizeUpstreamError(error);
        this.logger.warn(
          `chat_failover_attempt_failed provider=${params.provider} model=${params.model} keyId=${selectedKey.id} status=${normalized.statusCode} code=${normalized.code} attempt=${failoverCount + 1}`,
        );
        await this.keysService.reportFailure({
          keyId: selectedKey.id,
          provider: params.provider,
          statusCode: normalized.statusCode,
          errorCode: normalized.code,
          message: normalized.message,
          retryCount: failoverCount + 1,
        });
        if (normalized.code === ErrorCode.INVALID_REQUEST) {
          await this.keysService.updateStatus(selectedKey.id, KeyStatus.disabled);
        }
        const shouldFailover = this.shouldFailoverToNextKey(normalized.code);
        if (!shouldFailover) {
          this.metricsService.incError(normalized.code);
          throw new GatewayException(
            normalized.code,
            normalized.message,
            normalized.httpStatus,
            params.requestId,
          );
        }
        lastRetryableError = normalized;
        failoverCount += 1;
      }
    }
  }

  /**
   * 流式主链路结束后异步落库与统计，确保前端响应不被数据库写入阻塞。
   */
  private async finalizeStreamCompletion(params: {
    requestId: string;
    conversationId: string;
    provider: string;
    model: string;
    mergedMessages: Array<{ role: 'user' | 'assistant' | 'system' | 'summary'; content: string }>;
    incomingMessages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
    assistantContent: string;
    keyId: string;
    latencyMs: number;
  }) {
    try {
      await this.persistConversationMessages(
        params.conversationId,
        params.incomingMessages,
        params.assistantContent,
        params.model,
        params.provider,
      );

      await this.prisma.conversation.update({
        where: { id: params.conversationId },
        data: { stickyKeyId: params.keyId },
      });

      await this.prisma.usageLog.create({
        data: {
          requestId: params.requestId,
          conversationId: params.conversationId,
          keyId: params.keyId,
          provider: params.provider,
          model: params.model,
          promptTokens: this.roughTokenCount(JSON.stringify(params.mergedMessages)),
          completionTokens: this.roughTokenCount(params.assistantContent),
          totalTokens:
            this.roughTokenCount(JSON.stringify(params.mergedMessages)) +
            this.roughTokenCount(params.assistantContent),
          latencyMs: params.latencyMs,
          statusCode: 200,
          degraded: false,
        },
      });

      this.metricsService.incRequest(params.provider, 'success');
      this.metricsService.observeLatency(params.provider, params.latencyMs);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      this.logger.error(
        `chat_stream_finalize_failed conversationId=${params.conversationId} provider=${params.provider} model=${params.model} message=${message}`,
      );
      this.metricsService.incError(ErrorCode.INTERNAL_ERROR);
    }
  }

  /**
   * 会话过长时自动摘要，触发参数通过环境变量控制。
   */
  async buildContextMessages(conversationId: string, incomingMessages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>) {
    const summaryEnabled = this.configService.get<boolean>('summary.enabled');
    const triggerTokens = this.configService.get<number>('summary.triggerTokens') || 12000;
    const triggerMessages = this.configService.get<number>('summary.triggerMessages') || 30;
    const keepRecentTurns = this.configService.get<number>('summary.keepRecentTurns') || 8;
    const maxRecent = this.configService.get<number>('gateway.defaultRecentMessages') || 12;

    const history = await this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
    });
    const tokenEstimate = this.roughTokenCount(
      `${history.map((item) => item.content).join('\n')}\n${incomingMessages.map((item) => item.content).join('\n')}`,
    );

    if (summaryEnabled && (history.length >= triggerMessages || tokenEstimate >= triggerTokens)) {
      const recentMessages = history.slice(-keepRecentTurns * 2);
      const oldMessages = history.slice(0, Math.max(0, history.length - recentMessages.length));
      if (oldMessages.length > 0) {
        const summary = this.summarizeMessages(oldMessages.map((msg) => msg.content).join('\n'));
        await this.prisma.conversation.update({
          where: { id: conversationId },
          data: {
            summaryText: summary,
            summaryUpdatedAt: new Date(),
          },
        });
      }
      const conversation = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
      const summaryMessage = conversation?.summaryText
        ? [{ role: 'system' as const, content: `会话摘要：${conversation.summaryText}` }]
        : [];
      return [...summaryMessage, ...recentMessages.map((item) => ({ role: item.role, content: item.content })), ...incomingMessages];
    }

    const recent = history.slice(-maxRecent);
    return [...recent.map((item) => ({ role: item.role, content: item.content })), ...incomingMessages];
  }

  private async persistConversationMessages(
    conversationId: string,
    incomingMessages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
    assistantContent: string,
    model: string,
    provider: string,
  ) {
    const incomingCreates = incomingMessages.map((message) =>
      this.conversationsService.appendMessage({
        conversationId,
        role: message.role as MessageRole,
        content: message.content,
        model,
        provider,
      }),
    );
    await Promise.all(incomingCreates);
    await this.conversationsService.appendMessage({
      conversationId,
      role: MessageRole.assistant,
      content: assistantContent,
      model,
      provider,
    });
  }

  private summarizeMessages(text: string): string {
    const maxTokens = this.configService.get<number>('summary.maxTokens') || 512;
    const maxChars = maxTokens * 3;
    return `【摘要】${text.slice(0, maxChars)}${text.length > maxChars ? '...' : ''}`;
  }

  private roughTokenCount(content: string): number {
    return Math.ceil(content.length / 4);
  }

  /**
   * provider 优先使用前端显式传入值，避免仅靠 model 猜测导致路由到错误厂商。
   */
  private resolveProvider(model: string, requestedProvider?: string): string {
    const normalizedProvider = (requestedProvider || '').trim().toLowerCase();
    if (normalizedProvider) {
      if (['openai', 'anthropic', 'gemini'].includes(normalizedProvider)) {
        return normalizedProvider;
      }
      throw new GatewayException(
        ErrorCode.INVALID_REQUEST,
        `不支持的 provider: ${requestedProvider}`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (model.includes('gpt')) return 'openai';
    if (model.includes('claude')) return 'anthropic';
    if (model.includes('gemini')) return 'gemini';
    return 'openai';
  }

  /**
   * 上游请求统一重试入口：仅对超时和 5xx 做短重试，避免瞬时抖动导致失败。
   */
  private async requestUpstreamWithRetry(params: {
    provider: string;
    model: string;
    apiKey: string;
    messages: Array<{ role: 'user' | 'assistant' | 'system' | 'summary'; content: string }>;
  }): Promise<string> {
    const retryCount = this.configService.get<number>('gateway.retryCount') || 2;
    const retryBackoffMs = this.configService.get<number>('gateway.retryBackoffMs') || 500;
    let lastError: unknown;

    for (let attempt = 0; attempt <= retryCount; attempt += 1) {
      try {
        if (params.provider === 'openai') {
          return await this.callOpenAiCompletion(params);
        }
        if (params.provider === 'gemini') {
          return await this.callGeminiCompletion(params);
        }
        if (params.provider === 'anthropic') {
          return await this.callAnthropicCompletion(params);
        }
        throw new GatewayException(
          ErrorCode.INVALID_REQUEST,
          `不支持的 provider: ${params.provider}`,
          HttpStatus.BAD_REQUEST,
        );
      } catch (error) {
        lastError = error;
        const shouldRetry = this.shouldRetryUpstreamError(error);
        if (!shouldRetry || attempt >= retryCount) {
          break;
        }
        await this.sleep(retryBackoffMs * (attempt + 1));
      }
    }

    throw lastError;
  }

  /**
   * 真流式重试入口：上游流中断时按超时/5xx 策略重试，尽量保持会话可用性。
   */
  private async requestUpstreamStreamWithRetry(params: {
    provider: string;
    model: string;
    apiKey: string;
    messages: Array<{ role: 'user' | 'assistant' | 'system' | 'summary'; content: string }>;
    onSsePayload: (payload: string) => void;
  }): Promise<string> {
    const retryCount = this.configService.get<number>('gateway.retryCount') || 2;
    const retryBackoffMs = this.configService.get<number>('gateway.retryBackoffMs') || 500;
    let lastError: unknown;

    for (let attempt = 0; attempt <= retryCount; attempt += 1) {
      try {
        if (params.provider === 'openai') {
          return await this.callOpenAiStreamCompletion(params);
        }
        if (params.provider === 'gemini') {
          return await this.callGeminiStreamCompletion(params);
        }
        if (params.provider === 'anthropic') {
          return await this.callAnthropicStreamCompletion(params);
        }
        throw new GatewayException(
          ErrorCode.INVALID_REQUEST,
          `不支持的 provider: ${params.provider}`,
          HttpStatus.BAD_REQUEST,
        );
      } catch (error) {
        lastError = error;
        const shouldRetry = this.shouldRetryUpstreamError(error);
        if (!shouldRetry || attempt >= retryCount) {
          break;
        }
        await this.sleep(retryBackoffMs * (attempt + 1));
      }
    }
    throw lastError;
  }

  /**
   * OpenAI 原生流式调用，解析 SSE 的 delta.content 并实时透传。
   */
  private async callOpenAiStreamCompletion(params: {
    model: string;
    apiKey: string;
    messages: Array<{ role: 'user' | 'assistant' | 'system' | 'summary'; content: string }>;
    onSsePayload: (payload: string) => void;
  }): Promise<string> {
    const timeout = this.configService.get<number>('gateway.requestTimeoutMs') || 30000;
    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: params.model,
        messages: params.messages.map((item) => ({
          role: item.role === 'summary' ? 'system' : item.role,
          content: item.content,
        })),
        stream: true,
      },
      {
        timeout,
        responseType: 'stream',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
        },
      },
    );
    const stream = response.data as Readable;
    let content = '';
    await this.consumeSseStream(stream, (payload) => {
      if (payload === '[DONE]') return;
      const parsed = JSON.parse(payload) as {
        choices?: Array<{ delta?: { content?: string } }>;
      };
      const delta = parsed.choices?.[0]?.delta?.content || '';
      if (!delta) return;
      content += delta;
    }, params.onSsePayload);
    if (!content.trim()) {
      throw new GatewayException(
        ErrorCode.INTERNAL_ERROR,
        'OpenAI 返回空内容',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return content;
  }

  /**
   * Gemini 原生流式调用，消费 streamGenerateContent SSE 并透传文本片段。
   */
  private async callGeminiStreamCompletion(params: {
    model: string;
    apiKey: string;
    messages: Array<{ role: 'user' | 'assistant' | 'system' | 'summary'; content: string }>;
    onSsePayload: (payload: string) => void;
  }): Promise<string> {
    const timeout = this.configService.get<number>('gateway.requestTimeoutMs') || 30000;
    const contents = params.messages.map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }],
    }));
    const response = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        params.model,
      )}:streamGenerateContent`,
      { contents },
      {
        timeout,
        responseType: 'stream',
        params: { key: params.apiKey, alt: 'sse' },
        headers: { 'Content-Type': 'application/json' },
      },
    );
    const stream = response.data as Readable;
    let content = '';
    let lastPayload = '';
    await this.consumeSseStream(stream, (payload) => {
      lastPayload = payload;
      const delta = this.extractGeminiStreamText(payload);
      if (!delta) return;
      content += delta;
    }, params.onSsePayload);
    if (!content.trim()) {
      const upstreamHint = this.extractGeminiStreamHint(lastPayload);
      throw new GatewayException(
        ErrorCode.INTERNAL_ERROR,
        upstreamHint ? `Gemini 返回空内容（${upstreamHint}）` : 'Gemini 返回空内容',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return content;
  }

  /**
   * 兼容 Gemini SSE 的多种返回形态：对象、数组以及嵌套 response/candidates 结构。
   */
  private extractGeminiStreamText(payload: string): string {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return '';
    }
    const nodes = Array.isArray(parsed) ? parsed : [parsed];
    const texts: string[] = [];

    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const obj = node as {
        response?: { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const candidates = obj.candidates || obj.response?.candidates || [];
      for (const candidate of candidates) {
        const parts = candidate.content?.parts || [];
        for (const part of parts) {
          if (part.text) texts.push(part.text);
        }
      }
    }
    return texts.join('');
  }

  /**
   * 提取 Gemini 流空内容时的提示信息，帮助区分安全拦截、配额限制等场景。
   */
  private extractGeminiStreamHint(payload: string): string {
    if (!payload) return '';
    try {
      const parsed = JSON.parse(payload) as {
        promptFeedback?: { blockReason?: string };
        error?: { message?: string };
      };
      return (
        parsed.promptFeedback?.blockReason ||
        parsed.error?.message ||
        ''
      );
    } catch {
      return '';
    }
  }

  /**
   * Anthropic 原生流式调用，读取 content_block_delta 并转发 text 增量。
   */
  private async callAnthropicStreamCompletion(params: {
    model: string;
    apiKey: string;
    messages: Array<{ role: 'user' | 'assistant' | 'system' | 'summary'; content: string }>;
    onSsePayload: (payload: string) => void;
  }): Promise<string> {
    const timeout = this.configService.get<number>('gateway.requestTimeoutMs') || 30000;
    const systemPrompt = params.messages
      .filter((item) => item.role === 'system' || item.role === 'summary')
      .map((item) => item.content)
      .join('\n');
    const dialogueMessages = params.messages
      .filter((item) => item.role !== 'system' && item.role !== 'summary')
      .map((item) => ({
        role: item.role as 'user' | 'assistant',
        content: item.content,
      }));
    const response = await axios.post(
      'https://api.anthropic.com/v1/messages',
      {
        model: params.model,
        max_tokens: 1024,
        system: systemPrompt || undefined,
        messages: dialogueMessages,
        stream: true,
      },
      {
        timeout,
        responseType: 'stream',
        headers: {
          'x-api-key': params.apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
      },
    );
    const stream = response.data as Readable;
    let content = '';
    await this.consumeSseStream(stream, (payload) => {
      const parsed = JSON.parse(payload) as {
        type?: string;
        delta?: { text?: string };
      };
      if (parsed.type !== 'content_block_delta') return;
      const delta = parsed.delta?.text || '';
      if (!delta) return;
      content += delta;
    }, params.onSsePayload);
    if (!content.trim()) {
      throw new GatewayException(
        ErrorCode.INTERNAL_ERROR,
        'Anthropic 返回空内容',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return content;
  }

  /**
   * 通用 SSE 解析器：按 event 边界拆包，逐条交给回调处理。
   */
  private async consumeSseStream(
    stream: Readable,
    onData: (payload: string) => void,
    onSsePayload?: (payload: string) => void,
  ): Promise<void> {
    let buffer = '';
    const emitEventPayload = (event: string) => {
      const lines = event
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const dataLines = lines.filter((line) => line.startsWith('data:'));
      if (!dataLines.length) return;
      const payload = dataLines.map((line) => line.replace(/^data:\s*/, '').trim()).join('\n');
      if (!payload) return;
      onSsePayload?.(payload);
      onData(payload);
    };

    for await (const chunk of stream) {
      buffer += chunk.toString('utf-8');
      // 兼容 \n\n 与 \r\n\r\n 两种 SSE 事件分隔符，避免合法流被整段卡在 buffer 中。
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || '';
      for (const event of events) {
        emitEventPayload(event);
      }
    }
    if (buffer.trim()) {
      emitEventPayload(buffer);
    }
  }

  /**
   * OpenAI Chat Completions 标准调用。
   */
  private async callOpenAiCompletion(params: {
    model: string;
    apiKey: string;
    messages: Array<{ role: 'user' | 'assistant' | 'system' | 'summary'; content: string }>;
  }): Promise<string> {
    const timeout = this.configService.get<number>('gateway.requestTimeoutMs') || 30000;
    const response = await axios.post<{
      choices?: Array<{ message?: { content?: string } }>;
    }>(
      'https://api.openai.com/v1/chat/completions',
      {
        model: params.model,
        messages: params.messages.map((item) => ({
          role: item.role === 'summary' ? 'system' : item.role,
          content: item.content,
        })),
        stream: false,
      },
      {
        timeout,
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
        },
      },
    );

    const content = response.data?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new GatewayException(
        ErrorCode.INTERNAL_ERROR,
        'OpenAI 返回空内容',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return content;
  }

  /**
   * Gemini generateContent 调用，兼容常见 candidates/content/parts 返回结构。
   */
  private async callGeminiCompletion(params: {
    model: string;
    apiKey: string;
    messages: Array<{ role: 'user' | 'assistant' | 'system' | 'summary'; content: string }>;
  }): Promise<string> {
    const timeout = this.configService.get<number>('gateway.requestTimeoutMs') || 30000;
    const contents = params.messages.map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }],
    }));

    const response = await axios.post<{
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    }>(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent`,
      { contents },
      {
        timeout,
        params: { key: params.apiKey },
        headers: { 'Content-Type': 'application/json' },
      },
    );

    const parts = response.data?.candidates?.[0]?.content?.parts || [];
    const content = parts.map((item) => item.text || '').join('').trim();
    if (!content) {
      throw new GatewayException(
        ErrorCode.INTERNAL_ERROR,
        'Gemini 返回空内容',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return content;
  }

  /**
   * Anthropic Messages 调用，system 指令单独透传，其余消息保持对话顺序。
   */
  private async callAnthropicCompletion(params: {
    model: string;
    apiKey: string;
    messages: Array<{ role: 'user' | 'assistant' | 'system' | 'summary'; content: string }>;
  }): Promise<string> {
    const timeout = this.configService.get<number>('gateway.requestTimeoutMs') || 30000;
    const systemPrompt = params.messages
      .filter((item) => item.role === 'system' || item.role === 'summary')
      .map((item) => item.content)
      .join('\n');

    const dialogueMessages = params.messages
      .filter((item) => item.role !== 'system' && item.role !== 'summary')
      .map((item) => ({
        role: item.role as 'user' | 'assistant',
        content: item.content,
      }));

    const response = await axios.post<{
      content?: Array<{ type?: string; text?: string }>;
    }>(
      'https://api.anthropic.com/v1/messages',
      {
        model: params.model,
        max_tokens: 1024,
        system: systemPrompt || undefined,
        messages: dialogueMessages,
      },
      {
        timeout,
        headers: {
          'x-api-key': params.apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
      },
    );

    const content = (response.data?.content || [])
      .filter((item) => item.type === 'text')
      .map((item) => item.text || '')
      .join('')
      .trim();

    if (!content) {
      throw new GatewayException(
        ErrorCode.INTERNAL_ERROR,
        'Anthropic 返回空内容',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return content;
  }

  private shouldRetryUpstreamError(error: unknown): boolean {
    if (!axios.isAxiosError(error)) return false;
    if (error.code === 'ECONNABORTED') return true;
    const status = error.response?.status || 0;
    return status >= 500 && status < 600;
  }

  /**
   * 对 key 相关错误执行切 key，包含参数无效场景以支持“当前 key 失配时尝试下一把”策略。
   */
  private shouldFailoverToNextKey(code: ErrorCode): boolean {
    return (
      code === ErrorCode.RATE_LIMITED ||
      code === ErrorCode.UPSTREAM_TIMEOUT ||
      code === ErrorCode.UNAUTHORIZED_KEY ||
      code === ErrorCode.INVALID_REQUEST ||
      code === ErrorCode.INTERNAL_ERROR
    );
  }

  /**
   * 将上游异常映射为网关标准错误码，避免将厂商细节直接暴露给调用方。
   */
  private normalizeUpstreamError(error: unknown): {
    code: ErrorCode;
    message: string;
    httpStatus: HttpStatus;
    statusCode: number;
  } {
    if (error instanceof GatewayException) {
      const body = error.getResponse() as { error?: { code?: ErrorCode; message?: string } };
      const code = body?.error?.code || ErrorCode.INTERNAL_ERROR;
      const message = body?.error?.message || '上游调用失败';
      return {
        code,
        message,
        httpStatus: error.getStatus() as HttpStatus,
        statusCode: error.getStatus(),
      };
    }

    if (axios.isAxiosError(error)) {
      return this.normalizeAxiosError(error);
    }

    return {
      code: ErrorCode.INTERNAL_ERROR,
      message: '上游调用失败',
      httpStatus: HttpStatus.BAD_GATEWAY,
      statusCode: 500,
    };
  }

  private normalizeAxiosError(error: AxiosError): {
    code: ErrorCode;
    message: string;
    httpStatus: HttpStatus;
    statusCode: number;
  } {
    const upstreamDetail = this.extractAxiosErrorDetail(error);
    if (error.code === 'ECONNABORTED') {
      return {
        code: ErrorCode.UPSTREAM_TIMEOUT,
        message: '上游请求超时',
        httpStatus: HttpStatus.GATEWAY_TIMEOUT,
        statusCode: 504,
      };
    }

    const statusCode = error.response?.status || 500;
    if (statusCode === 401 || statusCode === 403) {
      return {
        code: ErrorCode.UNAUTHORIZED_KEY,
        message: '上游鉴权失败，请检查 API Key',
        httpStatus: HttpStatus.UNAUTHORIZED,
        statusCode,
      };
    }
    if (statusCode === 429) {
      return {
        code: ErrorCode.RATE_LIMITED,
        message: upstreamDetail
          ? `上游限流，请稍后重试（${upstreamDetail}）`
          : '上游限流，请稍后重试',
        httpStatus: HttpStatus.TOO_MANY_REQUESTS,
        statusCode,
      };
    }
    if (statusCode >= 400 && statusCode < 500) {
      return {
        code: ErrorCode.INVALID_REQUEST,
        message: '上游请求参数无效',
        httpStatus: HttpStatus.BAD_REQUEST,
        statusCode,
      };
    }
    // 上游 5xx 通常是暂时性服务异常，补充状态码与简要详情可显著提升排障效率。
    const serverErrorMessage = upstreamDetail
      ? `上游服务异常（HTTP ${statusCode}，${upstreamDetail}）`
      : `上游服务异常（HTTP ${statusCode}）`;
    return {
      code: ErrorCode.INTERNAL_ERROR,
      message: serverErrorMessage,
      httpStatus: HttpStatus.BAD_GATEWAY,
      statusCode,
    };
  }

  /**
   * 提取并裁剪上游错误详情，便于排查参数问题且避免日志泄露敏感信息。
   */
  private extractAxiosErrorDetail(error: AxiosError): string {
    const data = error.response?.data;
    if (!data) return '';
    let detail = '';
    if (typeof data === 'string') {
      detail = data;
    } else if (typeof data === 'object') {
      const body = data as {
        error?: { message?: string; code?: string };
        message?: string;
      };
      detail = body.error?.message || body.message || body.error?.code || '';
    }
    return detail.replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * 返回数据库中已存在的 provider 列表，供前端下拉选择，避免手填拼写错误。
   */
  async listProviders() {
    const providers = await this.prisma.llmKey.findMany({
      distinct: ['provider'],
      select: { provider: true },
      orderBy: { provider: 'asc' },
    });
    return providers.map((item) => item.provider);
  }

  /**
   * 实时查询上游模型列表：按 provider 选取可用 key 并请求对应厂商模型接口。
   * 仅返回模型名，不返回敏感 key 信息。
   */
  async listModels(provider?: string) {
    const targetProvider = (provider || '').trim().toLowerCase();
    if (!targetProvider) {
      throw new GatewayException(
        ErrorCode.INVALID_REQUEST,
        'provider 不能为空',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!['openai', 'gemini', 'anthropic'].includes(targetProvider)) {
      throw new GatewayException(
        ErrorCode.INVALID_REQUEST,
        `不支持的 provider: ${targetProvider}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const now = new Date();
    const key = await this.prisma.llmKey.findFirst({
      where: {
        provider: targetProvider,
        AND: [
          {
            OR: [
              { status: 'active' },
              { status: 'cooldown', cooldownUntil: { lte: now } },
            ],
          },
          { OR: [{ cooldownUntil: null }, { cooldownUntil: { lte: now } }] },
        ],
      },
      orderBy: [{ healthScore: 'desc' }, { lastUsedAt: 'asc' }, { weight: 'desc' }],
    });

    if (!key) {
      throw new GatewayException(
        ErrorCode.KEY_UNAVAILABLE,
        `provider=${targetProvider} 无可用 key，无法拉取模型列表`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (key.status === 'cooldown') {
      await this.prisma.llmKey.update({
        where: { id: key.id },
        data: {
          status: 'active',
          cooldownUntil: null,
        },
      });
    }

    const apiKey = this.infraService.decryptSecret(key.apiKeyCipher);

    try {
      let models: string[] = [];
      if (targetProvider === 'openai') {
        models = await this.fetchOpenAiModels(apiKey);
      } else if (targetProvider === 'gemini') {
        models = await this.fetchGeminiModels(apiKey);
      } else {
        models = await this.fetchAnthropicModels(apiKey);
      }

      const deduped = Array.from(new Set(models)).sort();
      return { provider: targetProvider, models: deduped };
    } catch (error) {
      if (axios.isAxiosError(error) && error.code === 'ECONNABORTED') {
        throw new GatewayException(
          ErrorCode.UPSTREAM_TIMEOUT,
          `provider=${targetProvider} 模型列表请求超时`,
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      throw new GatewayException(
        ErrorCode.INTERNAL_ERROR,
        `provider=${targetProvider} 模型列表请求失败`,
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /**
   * OpenAI 模型列表查询，返回原始 id 字段。
   */
  private async fetchOpenAiModels(apiKey: string): Promise<string[]> {
    const timeout = this.configService.get<number>('gateway.requestTimeoutMs') || 30000;
    const response = await axios.get<{ data: Array<{ id: string }> }>('https://api.openai.com/v1/models', {
      timeout,
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    return (response.data?.data || []).map((item) => item.id).filter(Boolean);
  }

  /**
   * Gemini 模型列表查询，接口返回 models/<name>，此处统一裁剪为 <name>。
   */
  private async fetchGeminiModels(apiKey: string): Promise<string[]> {
    const timeout = this.configService.get<number>('gateway.requestTimeoutMs') || 30000;
    const response = await axios.get<{ models?: Array<{ name?: string }> }>(
      'https://generativelanguage.googleapis.com/v1beta/models',
      {
        timeout,
        params: { key: apiKey },
      },
    );
    return (response.data?.models || [])
      .map((item) => item.name || '')
      .filter(Boolean)
      .map((name) => name.replace(/^models\//, ''));
  }

  /**
   * Anthropic 模型列表查询，优先读取 id/name 字段兼容不同响应结构。
   */
  private async fetchAnthropicModels(apiKey: string): Promise<string[]> {
    const timeout = this.configService.get<number>('gateway.requestTimeoutMs') || 30000;
    const response = await axios.get<{ data?: Array<{ id?: string; name?: string }> }>(
      'https://api.anthropic.com/v1/models',
      {
        timeout,
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
      },
    );
    return (response.data?.data || [])
      .map((item) => item.id || item.name || '')
      .filter(Boolean);
  }
}
