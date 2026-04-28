import { HttpStatus, Injectable } from '@nestjs/common';
import { MessageRole } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError } from 'axios';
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
    const provider = this.resolveProvider(dto.model);
    const selectedKey = await this.keysService.selectKey(provider, conversationId);
    const apiKey = this.infraService.decryptSecret(selectedKey.apiKeyCipher);

    try {
      const assistantContent = await this.requestUpstreamWithRetry({
        provider,
        model: dto.model,
        apiKey,
        messages: mergedMessages,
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
    } catch (error) {
      const normalized = this.normalizeUpstreamError(error);
      await this.keysService.reportFailure({
        keyId: selectedKey.id,
        provider,
        statusCode: normalized.statusCode,
        message: normalized.message,
        retryCount: 1,
      });
      this.metricsService.incError(normalized.code);
      throw new GatewayException(
        normalized.code,
        normalized.message,
        normalized.httpStatus,
        requestId,
      );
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

  private resolveProvider(model: string): string {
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
        message: '上游限流，请稍后重试',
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
    return {
      code: ErrorCode.INTERNAL_ERROR,
      message: '上游服务异常',
      httpStatus: HttpStatus.BAD_GATEWAY,
      statusCode,
    };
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
        status: 'active',
        OR: [{ cooldownUntil: null }, { cooldownUntil: { lte: now } }],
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
