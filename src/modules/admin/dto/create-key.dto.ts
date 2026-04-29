import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateKeyDto {
  @ApiProperty({ example: '生产环境-gemini主Key' })
  @IsString()
  @MaxLength(64)
  name!: string;

  @ApiProperty({ example: 'openai' })
  @IsString()
  provider!: string;

  @ApiProperty({ example: 'sk-xxxxxxxx' })
  @IsString()
  @MaxLength(256)
  api_key!: string;

  @ApiProperty({ required: false, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  weight?: number;

  @ApiProperty({ required: false, example: 3500 })
  @IsOptional()
  @IsInt()
  @Min(1)
  rpm_limit?: number;

  @ApiProperty({ required: false, example: 200000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  tpm_limit?: number;

  @ApiProperty({ required: false, example: 1000000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  daily_limit?: number;
}
