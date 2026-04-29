import { Injectable } from '@nestjs/common';
import { PrismaService } from 'nestjs-prisma';
import { KeyStatus } from '@prisma/client';
import { KeysService } from '../keys/keys.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly keysService: KeysService,
  ) {}

  async createKey(payload: {
    name: string;
    provider: string;
    apiKey: string;
    weight?: number;
    rpmLimit?: number;
    tpmLimit?: number;
    dailyLimit?: number;
  }) {
    return this.keysService.createKey(payload);
  }

  async updateKeyStatus(id: string, status: KeyStatus) {
    return this.keysService.updateStatus(id, status);
  }

  async deleteKey(id: string) {
    return this.keysService.deleteKey(id);
  }

  async updateKey(
    id: string,
    payload: {
      name?: string;
      provider?: string;
      apiKey?: string;
      weight?: number;
      rpmLimit?: number;
      tpmLimit?: number;
      dailyLimit?: number;
    },
  ) {
    return this.keysService.updateKey(id, payload);
  }

  /**
   * 查询 key 列表供管理台展示，默认按创建时间倒序。
   */
  async listKeys() {
    return this.prisma.llmKey.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * 管理端总览指标，便于运维快速定位可用性问题。
   */
  async getMetricsOverview() {
    const [allKeys, activeKeys, cooldownKeys, disabledKeys, totalUsage] =
      await Promise.all([
        this.prisma.llmKey.count(),
        this.prisma.llmKey.count({ where: { status: KeyStatus.active } }),
        this.prisma.llmKey.count({ where: { status: KeyStatus.cooldown } }),
        this.prisma.llmKey.count({ where: { status: KeyStatus.disabled } }),
        this.prisma.usageLog.aggregate({
          _sum: {
            totalTokens: true,
          },
          _avg: {
            latencyMs: true,
          },
        }),
      ]);

    return {
      keys: {
        all: allKeys,
        active: activeKeys,
        cooldown: cooldownKeys,
        disabled: disabledKeys,
      },
      usage: {
        total_tokens: totalUsage._sum.totalTokens || 0,
        avg_latency_ms: Math.round(totalUsage._avg.latencyMs || 0),
      },
    };
  }
}
