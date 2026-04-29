import { Body, Controller, Get, Headers, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { GatewayException } from '../../common/errors/gateway.exception';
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
        await this.chatService.streamComplete(dto, requestId, (payload) => {
          res.write(`data: ${payload}\n\n`);
        });
      } catch (error) {
        // GatewayException 的 Error.message 固定为 "Gateway Exception"，需要从响应体提取真实业务错误。
        let message = 'stream failed';
        if (error instanceof GatewayException) {
          const response = error.getResponse() as { error?: { message?: string } };
          message = response?.error?.message || message;
        } else if (error instanceof Error) {
          message = error.message || message;
        }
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
