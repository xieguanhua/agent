import { Body, Controller, Headers, Post, Res } from '@nestjs/common';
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
      // 这里给出 SSE 骨架，生产中可替换为逐 token 推送。
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.write(`data: ${JSON.stringify({ id: result.id, delta: result.choices[0].message.content })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    res.json(result);
  }
}
