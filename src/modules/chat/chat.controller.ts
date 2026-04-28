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

    if (dto.stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      try {
        const result = await this.chatService.streamComplete(dto, requestId, (delta) => {
          res.write(`data: ${JSON.stringify({ id: requestId, delta })}\n\n`);
        });
        res.write(
          `data: ${JSON.stringify({
            id: result.id,
            conversation_id: result.conversation_id,
            done: true,
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'stream failed';
        res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
      } finally {
        res.end();
      }
      return;
    }

    const result = await this.chatService.complete(dto, requestId);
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

}
