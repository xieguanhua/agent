import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class ChatMessageDto {
  @ApiProperty({ example: 'user' })
  @IsString()
  role!: 'user' | 'assistant' | 'system';

  @ApiProperty({ example: '帮我总结这个需求' })
  @IsString()
  content!: string;
}

export class ChatCompletionsDto {
  @ApiProperty({ example: 'conv-001', required: false })
  @IsOptional()
  @IsString()
  conversation_id?: string;

  @ApiProperty({ example: 'gpt-4o-mini' })
  @IsString()
  model!: string;

  @ApiProperty({ example: 'openai', required: false })
  @IsOptional()
  @IsString()
  provider?: string;

  @ApiProperty({ type: [ChatMessageDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  messages!: ChatMessageDto[];

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  stream?: boolean = false;
}
