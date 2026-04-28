import { ApiProperty } from '@nestjs/swagger';
import { KeyStatus } from '@prisma/client';
import { IsEnum } from 'class-validator';

export { KeyStatus };

export class UpdateKeyStatusDto {
  @ApiProperty({ enum: KeyStatus })
  @IsEnum(KeyStatus)
  status!: KeyStatus;
}
