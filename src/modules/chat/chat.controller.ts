import { Body, Controller, Get, Headers, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { InfraService } from '../infra/infra.service';
import { ChatCompletionsDto } from './dto/chat-completions.dto';
import { ChatService } from './chat.service';

@ApiTags('Chat')
@Controller('v1/chat')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly infraService: InfraService,
  ) {}

  @Post('completions')
  @ApiOperation({ summary: '聊天补全（支持同步与流式）' })
  async completions(
    @Body() dto: ChatCompletionsDto,
    @Headers('x-request-id') requestIdHeader: string | undefined,
    @Res() res: Response,
  ) {
    const requestId = requestIdHeader || this.infraService.newRequestId();
    const result = await this.chatService.complete(dto, requestId);

    if (dto.stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      const content = result.choices[0].message.content || '';
      const chunks = this.chunkText(content, 16);
      for (const chunk of chunks) {
        res.write(`data: ${JSON.stringify({ id: result.id, delta: chunk })}\n\n`);
        await this.sleep(18);
      }
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    res.json(result);
  }

  @Get('models')
  @ApiOperation({ summary: '按 provider 查询模型列表' })
  async listModels(@Query('provider') provider?: string) {
    const data = await this.chatService.listModels(provider);
    return { data };
  }

  @Get('providers')
  @ApiOperation({ summary: '查询已存在的 provider 列表' })
  async listProviders() {
    const data = await this.chatService.listProviders();
    return { data };
  }

  /**
   * 将完整文本切成小块，便于前端逐段渲染成“流式输出”体验。
   */
  private chunkText(text: string, chunkSize: number): string[] {
    if (!text) return [''];
    const chunks: string[] = [];
    for (let i = 0; i < text.length; i += chunkSize) {
      chunks.push(text.slice(i, i + chunkSize));
    }
    return chunks;
  }

  private sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
