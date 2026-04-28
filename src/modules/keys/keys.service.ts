import { HttpStatus, Injectable } from '@nestjs/common';
import { HealthEventType, KeyStatus } from '@prisma/client';
import { PrismaService } from 'nestjs-prisma';
import { GatewayException } from '../../common/errors/gateway.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { InfraService } from '../infra/infra.service';
import { MetricsService } from '../infra/metrics.service';

@Injectable()
export class KeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly infraService: InfraService,
    private readonly metricsService: MetricsService,
  ) {}

  /**
   * 新增 key 时仅保存密文和脱敏值，避免明文泄露风险。
   */
  async createKey(payload: {
    provider: string;
    apiKey: string;
    weight?: number;
    rpmLimit?: number;
    tpmLimit?: number;
    dailyLimit?: number;
  }) {
    const cipher = this.infraService.encryptSecret(payload.apiKey);
    return this.prisma.llmKey.create({
      data: {
        provider: payload.provider,
        apiKeyCipher: cipher,
        apiKeyMask: this.infraService.maskSecret(payload.apiKey),
        weight: payload.weight || 1,
        rpmLimit: payload.rpmLimit,
        tpmLimit: payload.tpmLimit,
        dailyLimit: payload.dailyLimit,
      },
    });
  }

  async updateStatus(id: string, status: KeyStatus) {
    return this.prisma.llmKey.update({
      where: { id },
      data: {
        status,
      },
    });
  }

  /**
   * 管理端删除为物理删除，避免误将“删除”实现为仅改状态导致语义混淆。
   */
  async deleteKey(id: string) {
    return this.prisma.llmKey.delete({
      where: { id },
    });
  }

  /**
   * 加权轮询 + 健康分 + 会话粘性，返回当前请求最优 key。
   */
  async selectKey(provider: string, conversationId?: string) {
    const now = new Date();
    const availableKeys = await this.prisma.llmKey.findMany({
      where: {
        provider,
        status: KeyStatus.active,
        OR: [{ cooldownUntil: null }, { cooldownUntil: { lte: now } }],
      },
      orderBy: [{ healthScore: 'desc' }, { lastUsedAt: 'asc' }, { weight: 'desc' }],
    });

    this.metricsService.setAvailableKeys(provider, availableKeys.length);

    if (!availableKeys.length) {
      throw new GatewayException(
        ErrorCode.KEY_UNAVAILABLE,
        `provider=${provider} 暂无可用 key`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (conversationId) {
      const conversation = await this.prisma.conversation.findUnique({
        where: { id: conversationId },
      });
      const sticky = availableKeys.find((item) => item.id === conversation?.stickyKeyId);
      if (sticky) {
        return sticky;
      }
    }

    const weightedPool = availableKeys.flatMap((key) =>
      Array(Math.max(1, key.weight)).fill(key),
    );
    const picked = weightedPool[Math.floor(Math.random() * weightedPool.length)];
    return picked;
  }

  /**
   * 上游失败后更新 key 状态，避免 429 风暴持续放大。
   */
  async reportFailure(params: {
    keyId: string;
    provider: string;
    statusCode: number;
    message: string;
    retryCount: number;
  }) {
    const now = new Date();
    const key = await this.prisma.llmKey.findUnique({ where: { id: params.keyId } });
    if (!key) return;

    let nextStatus: KeyStatus = key.status;
    let cooldownUntil: Date | null = null;
    let eventType: HealthEventType = 'upstream_error';
    let backoffSeconds: number | null = null;

    if (params.statusCode === 401 || params.statusCode === 403) {
      nextStatus = KeyStatus.disabled;
      eventType = 'unauthorized';
    } else if (params.statusCode === 429) {
      nextStatus = KeyStatus.cooldown;
      eventType = 'rate_limited';
      backoffSeconds = Math.min(300, 2 ** Math.max(1, params.retryCount) * 10);
      cooldownUntil = new Date(now.getTime() + backoffSeconds * 1000);
    } else if (params.statusCode >= 500) {
      eventType = 'upstream_error';
      backoffSeconds = 5;
      cooldownUntil = new Date(now.getTime() + backoffSeconds * 1000);
    }

    await this.prisma.$transaction([
      this.prisma.llmKey.update({
        where: { id: params.keyId },
        data: {
          status: nextStatus,
          lastError: params.message,
          failCount: { increment: 1 },
          cooldownUntil,
          healthScore: Math.max(10, key.healthScore - 10),
        },
      }),
      this.prisma.keyHealthEvent.create({
        data: {
          keyId: params.keyId,
          provider: params.provider,
          eventType,
          statusCode: params.statusCode,
          message: params.message,
          backoffSeconds,
        },
      }),
    ]);
  }
}
