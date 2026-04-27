import { Injectable, Logger } from '@nestjs/common';
import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class InfraService {
  private readonly logger = new Logger(InfraService.name);

  constructor(private readonly configService: ConfigService) {}

  /**
   * 生成请求链路 ID，便于日志和指标关联。
   */
  newRequestId(): string {
    return randomBytes(8).toString('hex');
  }

  /**
   * 对 API Key 进行 AES-GCM 加密存储，避免明文落库。
   */
  encryptSecret(plainText: string): string {
    const iv = randomBytes(12);
    const key = this.getKey();
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plainText, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
  }

  /**
   * 解密密文供上游请求使用，不写日志。
   */
  decryptSecret(cipherText: string): string {
    const [ivHex, tagHex, dataHex] = cipherText.split('.');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.getKey(),
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  }

  /**
   * 敏感值脱敏显示，仅保留前后几位用于排障。
   */
  maskSecret(value: string): string {
    if (value.length <= 10) {
      return '***';
    }
    return `${value.slice(0, 4)}***${value.slice(-4)}`;
  }

  /**
   * 记录结构化日志，不输出敏感明文。
   */
  logInfo(message: string, context: Record<string, unknown>): void {
    this.logger.log(JSON.stringify({ message, ...context }));
  }

  hashText(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private getKey(): Buffer {
    const secret = this.configService.get<string>('security.keyEncryptSecret') || '';
    if (secret.length < 32) {
      this.logger.warn('KEY_ENCRYPT_SECRET 长度不足 32，已使用哈希派生密钥');
    }
    return createHash('sha256').update(secret).digest();
  }
}
