import type { Config } from './config.interface';

export default (): Config => ({
  nest: {
    port: Number(process.env.PORT || 3000),
  },
  cors: {
    enabled: process.env.CORS_ENABLED !== 'false',
  },
  swagger: {
    enabled: process.env.SWAGGER_ENABLED !== 'false',
    title: process.env.SWAGGER_TITLE || 'LLM Gateway API',
    description: process.env.SWAGGER_DESCRIPTION || 'LLM API 中转网关接口文档',
    version: process.env.SWAGGER_VERSION || '1.0.0',
    path: process.env.SWAGGER_PATH || 'docs',
  },
  gateway: {
    requestTimeoutMs: Number(process.env.REQUEST_TIMEOUT_MS || 30000),
    retryCount: Number(process.env.RETRY_COUNT || 2),
    retryBackoffMs: Number(process.env.RETRY_BACKOFF_MS || 500),
    defaultRecentMessages: Number(process.env.DEFAULT_RECENT_MESSAGES || 12),
  },
  summary: {
    enabled: process.env.SUMMARY_ENABLED !== 'false',
    triggerTokens: Number(process.env.SUMMARY_TRIGGER_TOKENS || 12000),
    triggerMessages: Number(process.env.SUMMARY_TRIGGER_MESSAGES || 30),
    model: process.env.SUMMARY_MODEL || 'gpt-4o-mini',
    maxTokens: Number(process.env.SUMMARY_MAX_TOKENS || 512),
    keepRecentTurns: Number(process.env.SUMMARY_KEEP_RECENT_TURNS || 8),
  },
  security: {
    keyEncryptSecret:
      process.env.KEY_ENCRYPT_SECRET || 'replace-with-32-char-secret',
  },
});
