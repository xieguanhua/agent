# 交付清单（按要求顺序）

## 1) 项目目录结构

```text
.
├─ src/
│  ├─ common/
│  │  ├─ configs/
│  │  └─ errors/
│  ├─ modules/
│  │  ├─ infra/
│  │  ├─ keys/
│  │  ├─ conversations/
│  │  ├─ chat/
│  │  ├─ admin/
│  │  └─ metrics/
│  ├─ app.controller.ts
│  ├─ app.module.ts
│  └─ main.ts
├─ prisma/
│  ├─ schema.prisma
│  ├─ ddl.sql
│  └─ seed.ts
├─ deploy/
│  ├─ ecosystem.config.cjs
│  └─ llm-gateway.service
├─ docs/
│  ├─ gateway-blueprint.md
│  └─ delivery-10-items.md
└─ .cursor/rules/
   ├─ gateway-core.mdc
   └─ gateway-summary-env.mdc
```

## 2) `.env.example`（必要变量）

- 已落地根目录 `.env.example`，包含以下关键项：
  - 连接：`DATABASE_URL`、`REDIS_URL`
  - 出口：`HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY`
  - 稳定性：`REQUEST_TIMEOUT_MS`、`RETRY_COUNT`、`RETRY_BACKOFF_MS`
  - 摘要：`SUMMARY_ENABLED`、`SUMMARY_TRIGGER_TOKENS`、`SUMMARY_TRIGGER_MESSAGES`、`SUMMARY_MODEL`、`SUMMARY_MAX_TOKENS`、`SUMMARY_KEEP_RECENT_TURNS`
  - 安全：`KEY_ENCRYPT_SECRET`
  - 文档：`SWAGGER_*`

## 3) PostgreSQL DDL

- 已落地 `prisma/ddl.sql`，包含：
  - `llm_keys`
  - `conversations`
  - `messages`
  - `usage_logs`
  - `key_health_events`

## 4) 核心模块代码骨架（可运行）

- 入口：`src/main.ts`（Swagger、校验、全局异常）
- 业务模块：
  - `src/modules/chat/*`
  - `src/modules/conversations/*`
  - `src/modules/admin/*`
  - `src/modules/keys/*`
  - `src/modules/infra/*`
  - `src/modules/metrics/*`

### API 定义与示例

1. `POST /v1/chat/completions`
请求：
```json
{
  "conversation_id": "conv-001",
  "model": "gpt-4o-mini",
  "stream": false,
  "messages": [
    { "role": "user", "content": "请总结网关设计重点" }
  ]
}
```
响应：
```json
{
  "id": "req_abc",
  "object": "chat.completion",
  "conversation_id": "conv-001",
  "model": "gpt-4o-mini",
  "choices": [
    { "index": 0, "message": { "role": "assistant", "content": "..." } }
  ]
}
```

2. `POST /v1/conversations`
请求：
```json
{ "tenantId": "tenant-a", "userId": "user-1001" }
```
响应：
```json
{ "data": { "id": "conv-001", "tenantId": "tenant-a", "userId": "user-1001" } }
```

3. `GET /v1/conversations/:id/messages`
响应：
```json
{
  "data": [
    { "id": "msg1", "role": "user", "content": "hello" },
    { "id": "msg2", "role": "assistant", "content": "hi" }
  ]
}
```

4. `POST /v1/admin/keys`
请求：
```json
{
  "provider": "openai",
  "api_key": "sk-xxxx",
  "weight": 2,
  "rpm_limit": 3500,
  "tpm_limit": 180000,
  "daily_limit": 1000000
}
```
响应：
```json
{ "data": { "id": "key_001", "provider": "openai", "apiKeyMask": "sk-12***abcd" } }
```

5. `PATCH /v1/admin/keys/:id/status`
请求：
```json
{ "status": "disabled" }
```
响应：
```json
{ "data": { "id": "key_001", "status": "disabled" } }
```

6. `GET /v1/admin/metrics/overview`
响应：
```json
{
  "data": {
    "keys": { "all": 12, "active": 8, "cooldown": 3, "disabled": 1 },
    "usage": { "total_tokens": 123456, "avg_latency_ms": 420 }
  }
}
```

## 5) Key 选择与故障切换伪代码

```ts
selectKey(provider, conversationId):
  available = keys where status=active and cooldown_until<=now
  if empty -> KEY_UNAVAILABLE
  if conversation.sticky_key in available -> return sticky
  return weighted_random(sort by health_score desc)

handleFailure(statusCode):
  if 429 -> cooldown with exponential backoff
  if 401/403 -> disable key and alert
  if 5xx/timeout -> short retry then switch backup key
```

## 6) 会话摘要策略实现示例

```ts
if SUMMARY_ENABLED and (
  historyTokens >= SUMMARY_TRIGGER_TOKENS or
  historyCount >= SUMMARY_TRIGGER_MESSAGES
):
  summary = summarize(oldMessages, SUMMARY_MODEL, SUMMARY_MAX_TOKENS)
  save(summary)
  prompt = [system, summary, recent(SUMMARY_KEEP_RECENT_TURNS), current]
else:
  prompt = [system, recent(DEFAULT_RECENT_MESSAGES), current]
```

## 7) 非 Docker 部署

- PM2：`pm2 start deploy/ecosystem.config.cjs`
- systemd：`deploy/llm-gateway.service`
- PostgreSQL/Redis 可本机安装或托管服务

## 8) 最小可运行步骤

1. `npm install`
2. `cp .env.example .env`
3. `npx prisma migrate dev --name init_gateway`
4. `npx prisma generate`
5. `npm run start:dev`
6. 访问：
   - `http://localhost:3000/docs`
   - `http://localhost:3000/docs-json`
   - `http://localhost:3000/metrics`

## 9) 风险清单与合规建议

- 风险：
  - 上游 429/5xx 导致重试放大
  - key 状态不一致导致选路抖动
  - prompt 或 key 泄露风险
- 合规建议：
  - 禁止明文 key 落库与落日志
  - 最小权限 + 审计
  - 密钥轮换 + 数据保留策略
  - 不做绕过风控设计

## 10) 后续迭代路线图（v1 -> v2）

- v1：多 key 切换、会话记忆、摘要、Swagger、Prometheus
- v1.5：BullMQ 削峰、告警治理、容量压测
- v2：成本/时延/质量策略路由、租户配额中心、灰度发布
