import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateConversationDto {
  @ApiProperty({ required: false, example: 'tenant-a' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tenantId?: string;

  @ApiProperty({ required: false, example: 'user-1001' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  userId?: string;
}
