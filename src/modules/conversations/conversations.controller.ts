import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import { ConversationQueryDto } from './dto/conversation-query.dto';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { MessageQueryDto } from './dto/message-query.dto';
import { ConversationsService } from './conversations.service';

@ApiTags('Conversations')
@Controller('v1/conversations')
export class ConversationsController {
  constructor(private readonly conversationsService: ConversationsService) {}

  private normalizeLimit(limit?: number | string, fallback = 50): number {
    const parsed = Number(limit);
    if (!Number.isFinite(parsed)) return fallback;
    if (parsed < 1) return 1;
    if (parsed > 200) return 200;
    return Math.trunc(parsed);
  }

  @Post()
  @ApiOperation({ summary: '创建会话' })
  async create(@Body() dto: CreateConversationDto) {
    const id = randomUUID();
    const conversation = await this.conversationsService.createConversation(id, dto);
    return { data: conversation };
  }

  @Get()
  @ApiOperation({ summary: '查询会话列表' })
  async list(@Query() query: ConversationQueryDto) {
    const conversations = await this.conversationsService.listConversations(
      this.normalizeLimit(query.limit),
    );
    return { data: conversations };
  }

  @Get(':id/messages')
  @ApiOperation({ summary: '查询会话消息' })
  async listMessages(@Param('id') id: string, @Query() query: MessageQueryDto) {
    const messages = await this.conversationsService.getMessages(id, this.normalizeLimit(query.limit));
    return { data: messages };
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除会话（含消息）' })
  async remove(@Param('id') id: string) {
    const data = await this.conversationsService.deleteConversation(id);
    return { data };
  }
}
