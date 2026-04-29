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
    name: string;
    provider: string;
    apiKey: string;
    weight?: number;
    rpmLimit?: number;
    tpmLimit?: number;
    dailyLimit?: number;
  }) {
    const normalizedName = payload.name.trim();
    const normalizedProvider = payload.provider.trim();
    const normalizedApiKey = payload.apiKey.trim();
    if (!normalizedName) {
      throw new GatewayException(
        ErrorCode.INVALID_REQUEST,
        'name 不能为空',
        HttpStatus.BAD_REQUEST,
      );
    }
    const existingKeys = await this.prisma.llmKey.findMany({
      where: { provider: normalizedProvider },
      select: { id: true, apiKeyCipher: true },
    });

    // 由于密文使用随机 IV，无法直接按密文判重，这里在内存中解密后做等值比较。
    const duplicated = existingKeys.some(
      (item) =>
        this.infraService.decryptSecret(item.apiKeyCipher) === normalizedApiKey,
    );
    if (duplicated) {
      throw new GatewayException(
        ErrorCode.INVALID_REQUEST,
        `provider=${normalizedProvider} 的 API Key 已存在，禁止重复提交`,
        HttpStatus.CONFLICT,
      );
    }

    const cipher = this.infraService.encryptSecret(normalizedApiKey);
    return this.prisma.llmKey.create({
      data: {
        name: normalizedName,
        provider: normalizedProvider,
        apiKeyCipher: cipher,
        apiKeyMask: this.infraService.maskSecret(normalizedApiKey),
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
        cooldownUntil: status === KeyStatus.active ? null : undefined,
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
   * 编辑 key 时支持按需更新字段，并对 provider+apiKey 的组合执行去重校验。
   */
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
    const current = await this.prisma.llmKey.findUnique({ where: { id } });
    if (!current) {
      throw new GatewayException(
        ErrorCode.INVALID_REQUEST,
        'key 不存在',
        HttpStatus.NOT_FOUND,
      );
    }

    const normalizedName = payload.name?.trim();
    if (payload.name !== undefined && !normalizedName) {
      throw new GatewayException(
        ErrorCode.INVALID_REQUEST,
        'name 不能为空',
        HttpStatus.BAD_REQUEST,
      );
    }

    const normalizedProvider = payload.provider?.trim();
    if (payload.provider !== undefined && !normalizedProvider) {
      throw new GatewayException(
        ErrorCode.INVALID_REQUEST,
        'provider 不能为空',
        HttpStatus.BAD_REQUEST,
      );
    }

    const normalizedApiKey = payload.apiKey?.trim();
    if (payload.apiKey !== undefined && !normalizedApiKey) {
      throw new GatewayException(
        ErrorCode.INVALID_REQUEST,
        'api_key 不能为空',
        HttpStatus.BAD_REQUEST,
      );
    }

    const targetProvider = normalizedProvider ?? current.provider;
    const targetApiKeyCipher = normalizedApiKey
      ? this.infraService.encryptSecret(normalizedApiKey)
      : undefined;
    const targetApiKeyMask = normalizedApiKey
      ? this.infraService.maskSecret(normalizedApiKey)
      : undefined;

    if (normalizedApiKey) {
      const existingKeys = await this.prisma.llmKey.findMany({
        where: { provider: targetProvider, id: { not: id } },
        select: { id: true, apiKeyCipher: true },
      });
      const duplicated = existingKeys.some(
        (item) =>
          this.infraService.decryptSecret(item.apiKeyCipher) ===
          normalizedApiKey,
      );
      if (duplicated) {
        throw new GatewayException(
          ErrorCode.INVALID_REQUEST,
          `provider=${targetProvider} 的 API Key 已存在，禁止重复提交`,
          HttpStatus.CONFLICT,
        );
      }
    }

    return this.prisma.llmKey.update({
      where: { id },
      data: {
        ...(normalizedName !== undefined ? { name: normalizedName } : {}),
        ...(normalizedProvider !== undefined
          ? { provider: normalizedProvider }
          : {}),
        ...(targetApiKeyCipher
          ? {
              apiKeyCipher: targetApiKeyCipher,
              apiKeyMask: targetApiKeyMask,
            }
          : {}),
        ...(payload.weight !== undefined ? { weight: payload.weight } : {}),
        ...(payload.rpmLimit !== undefined
          ? { rpmLimit: payload.rpmLimit }
          : {}),
        ...(payload.tpmLimit !== undefined
          ? { tpmLimit: payload.tpmLimit }
          : {}),
        ...(payload.dailyLimit !== undefined
          ? { dailyLimit: payload.dailyLimit }
          : {}),
      },
    });
  }

  /**
   * 加权轮询 + 健康分 + 会话粘性，返回当前请求最优 key。
   */
  async selectKey(
    provider: string,
    conversationId?: string,
    excludedKeyIds: string[] = [],
  ) {
    const now = new Date();
    const availableKeys = await this.prisma.llmKey.findMany({
      where: {
        provider,
        AND: [
          {
            OR: [
              { status: KeyStatus.active },
              { status: KeyStatus.cooldown, cooldownUntil: { lte: now } },
            ],
          },
          { OR: [{ cooldownUntil: null }, { cooldownUntil: { lte: now } }] },
          ...(excludedKeyIds.length ? [{ id: { notIn: excludedKeyIds } }] : []),
        ],
      },
      orderBy: [
        { healthScore: 'desc' },
        { lastUsedAt: 'asc' },
        { weight: 'desc' },
      ],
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
      const sticky = availableKeys.find(
        (item) => item.id === conversation?.stickyKeyId,
      );
      if (sticky) {
        return sticky;
      }
    }

    const weightedPool = availableKeys.flatMap((key) =>
      Array(Math.max(1, key.weight)).fill(key),
    );
    const picked =
      weightedPool[Math.floor(Math.random() * weightedPool.length)];
    // 冷却结束后自动恢复为 active，避免 key 永久停留在 cooldown 状态。
    if (picked.status === KeyStatus.cooldown) {
      await this.prisma.llmKey.update({
        where: { id: picked.id },
        data: {
          status: KeyStatus.active,
          cooldownUntil: null,
        },
      });
      return { ...picked, status: KeyStatus.active, cooldownUntil: null };
    }
    return picked;
  }

  /**
   * 上游失败后更新 key 状态，避免 429 风暴持续放大。
   */
  async reportFailure(params: {
    keyId: string;
    provider: string;
    statusCode: number;
    errorCode?: ErrorCode;
    message: string;
    retryCount: number;
  }) {
    const now = new Date();
    const key = await this.prisma.llmKey.findUnique({
      where: { id: params.keyId },
    });
    if (!key) return;

    let nextStatus: KeyStatus = key.status;
    let cooldownUntil: Date | null = null;
    let eventType: HealthEventType = 'upstream_error';
    let backoffSeconds: number | null = null;

    if (
      params.errorCode === ErrorCode.UNAUTHORIZED_KEY ||
      params.errorCode === ErrorCode.INVALID_REQUEST ||
      params.statusCode === 401 ||
      params.statusCode === 403
    ) {
      nextStatus = KeyStatus.disabled;
      eventType =
        params.errorCode === ErrorCode.UNAUTHORIZED_KEY
          ? 'unauthorized'
          : 'upstream_error';
    } else if (params.statusCode === 429) {
      nextStatus = KeyStatus.cooldown;
      eventType = 'rate_limited';
      backoffSeconds = Math.min(300, 2 ** Math.max(1, params.retryCount) * 10);
      cooldownUntil = new Date(now.getTime() + backoffSeconds * 1000);
    } else if (params.statusCode >= 500) {
      nextStatus = KeyStatus.cooldown;
      eventType = 'upstream_error';
      // 5xx 代表上游服务不稳定，进入 5 分钟冷却窗口，避免同一 key 持续雪崩重试。
      backoffSeconds = 300;
      cooldownUntil = new Date(now.getTime() + backoffSeconds * 1000);
    } else if (params.statusCode >= 400 && params.statusCode < 500) {
      // 兜底策略：除 429 外的 4xx 视为不可恢复错误，直接禁用，避免该 key 被反复选中。
      nextStatus = KeyStatus.disabled;
      eventType = 'upstream_error';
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
