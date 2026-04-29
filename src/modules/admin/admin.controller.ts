import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminService } from './admin.service';
import { CreateKeyDto } from './dto/create-key.dto';
import { UpdateKeyDto } from './dto/update-key.dto';
import { UpdateKeyStatusDto } from './dto/update-key-status.dto';

@ApiTags('Admin')
@Controller('v1/admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('keys')
  @ApiOperation({ summary: '查询 key 列表' })
  async listKeys() {
    const keys = await this.adminService.listKeys();
    return { data: keys };
  }

  @Post('keys')
  @ApiOperation({ summary: '新增 API Key' })
  async createKey(@Body() dto: CreateKeyDto) {
    const key = await this.adminService.createKey({
      name: dto.name,
      provider: dto.provider,
      apiKey: dto.api_key,
      weight: dto.weight,
      rpmLimit: dto.rpm_limit,
      tpmLimit: dto.tpm_limit,
      dailyLimit: dto.daily_limit,
    });
    return { data: key };
  }

  @Patch('keys/:id/status')
  @ApiOperation({ summary: '修改 key 状态' })
  async updateStatus(@Param('id') id: string, @Body() dto: UpdateKeyStatusDto) {
    const key = await this.adminService.updateKeyStatus(id, dto.status);
    return { data: key };
  }

  @Patch('keys/:id')
  @ApiOperation({ summary: '编辑 API Key' })
  async updateKey(@Param('id') id: string, @Body() dto: UpdateKeyDto) {
    const key = await this.adminService.updateKey(id, {
      name: dto.name,
      provider: dto.provider,
      apiKey: dto.api_key,
      weight: dto.weight,
      rpmLimit: dto.rpm_limit,
      tpmLimit: dto.tpm_limit,
      dailyLimit: dto.daily_limit,
    });
    return { data: key };
  }

  @Delete('keys/:id')
  @ApiOperation({ summary: '删除 API Key' })
  async deleteKey(@Param('id') id: string) {
    const key = await this.adminService.deleteKey(id);
    return { data: key };
  }

  @Get('metrics/overview')
  @ApiOperation({ summary: '管理总览指标' })
  async metricsOverview() {
    const data = await this.adminService.getMetricsOverview();
    return { data };
  }
}
