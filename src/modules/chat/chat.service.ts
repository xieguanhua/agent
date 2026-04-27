import { HttpStatus, Injectable } from '@nestjs/common';
import { MessageRole } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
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

    try {
      // 真实项目中此处应调用 provider adapter，本骨架返回可替换的占位结果。
      const assistantContent = `已收到 ${mergedMessages.length} 条上下文，模型=${dto.model}。`;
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
      await this.keysService.reportFailure({
        keyId: selectedKey.id,
        provider,
        statusCode: 500,
        message: (error as Error).message,
        retryCount: 1,
      });
      this.metricsService.incError(ErrorCode.INTERNAL_ERROR);
      throw new GatewayException(
        ErrorCode.INTERNAL_ERROR,
        '上游调用失败',
        HttpStatus.BAD_GATEWAY,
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
}
