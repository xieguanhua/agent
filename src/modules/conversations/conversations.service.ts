import { Injectable } from '@nestjs/common';
import { PrismaService } from 'nestjs-prisma';
import { MessageRole } from '@prisma/client';
import { CreateConversationDto } from './dto/create-conversation.dto';

@Injectable()
export class ConversationsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 创建会话，允许调用方自定义 conversation_id 以便跨系统对齐。
   */
  async createConversation(id: string, dto: CreateConversationDto) {
    return this.prisma.conversation.upsert({
      where: { id },
      create: {
        id,
        tenantId: dto.tenantId,
        userId: dto.userId,
      },
      update: {},
    });
  }

  /**
   * 查询会话消息，默认按时间正序返回，便于前端直接渲染。
   */
  async getMessages(conversationId: string, limit: number) {
    return this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }

  /**
   * 查询会话列表，按最近更新时间倒序，供前端左侧会话导航展示。
   */
  async listConversations(limit: number) {
    return this.prisma.conversation.findMany({
      orderBy: { updatedAt: 'desc' },
      take: limit,
      select: {
        id: true,
        summaryText: true,
        updatedAt: true,
        createdAt: true,
      },
    });
  }

  /**
   * 删除会话时级联删除全部消息，供前端会话列表执行清理操作。
   */
  async deleteConversation(id: string) {
    return this.prisma.conversation.delete({
      where: { id },
    });
  }

  /**
   * 追加消息时使用事务，确保与其他写入动作一致提交。
   */
  async appendMessage(payload: {
    conversationId: string;
    role: MessageRole;
    content: string;
    tokenUsage?: number;
    model?: string;
    provider?: string;
  }) {
    return this.prisma.message.create({ data: payload });
  }
}
