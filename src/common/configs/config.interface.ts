export interface Config {
  nest: NestConfig;
  cors: CorsConfig;
  swagger: SwaggerConfig;
  gateway: GatewayConfig;
  summary: SummaryConfig;
  security: SecurityConfig;
}

export interface NestConfig {
  port: number;
}

export interface CorsConfig {
  enabled: boolean;
}

export interface SwaggerConfig {
  enabled: boolean;
  title: string;
  description: string;
  version: string;
  path: string;
}

export interface SecurityConfig {
  keyEncryptSecret: string;
}

export interface GatewayConfig {
  requestTimeoutMs: number;
  retryCount: number;
  retryBackoffMs: number;
  defaultRecentMessages: number;
}

export interface SummaryConfig {
  enabled: boolean;
  triggerTokens: number;
  triggerMessages: number;
  model: string;
  maxTokens: number;
  keepRecentTurns: number;
}
