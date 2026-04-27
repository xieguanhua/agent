# LLM API 中转网关交付说明

## 1) 项目目录结构

```text
src/
  common/
    configs/
    errors/
  modules/
    infra/
    keys/
    conversations/
    chat/
    admin/
    metrics/
  app.module.ts
  main.ts
prisma/
  schema.prisma
  ddl.sql
deploy/
  ecosystem.config.cjs
  llm-gateway.service
.cursor/rules/
  gateway-core.mdc
  gateway-summary-env.mdc
```

## 2) `.env.example`

已提供在项目根目录，包含：
- 数据库与 Redis 连接
- 固定出口代理变量 `HTTP_PROXY/HTTPS_PROXY/NO_PROXY`
- 摘要环境变量 `SUMMARY_*`
- 网关稳定性配置 `REQUEST_TIMEOUT_MS/RETRY_COUNT`

## 3) PostgreSQL DDL

见 `prisma/ddl.sql`，覆盖：
- `llm_keys`
- `conversations`
- `messages`
- `usage_logs`
- `key_health_events`

## 4) 核心模块代码骨架（可运行）

- 入口：`src/main.ts`
- 模块聚合：`src/app.module.ts`
- 聊天接口：`src/modules/chat/chat.controller.ts`
- 会话接口：`src/modules/conversations/conversations.controller.ts`
- 管理接口：`src/modules/admin/admin.controller.ts`
- 指标接口：`src/modules/metrics/metrics.controller.ts`

## 5) Key 选择与故障切换伪代码

```ts
function pickKey(provider, conversationId):
  keys = queryActiveKeys(provider, cooldownUntil <= now)
  if keys.empty: throw KEY_UNAVAILABLE

  sticky = getConversationStickyKey(conversationId)
  if sticky in keys: return sticky

  weighted = expandByWeight(keys)
  return random(weighted sorted by healthScore desc)

function onKeyFailure(key, statusCode, retryCount):
  if statusCode in [401, 403]:
    key.status = disabled
    alert("key unauthorized")
  else if statusCode == 429:
    key.status = cooldown
    key.cooldownUntil = now + expBackoff(retryCount)
  else if statusCode >= 500 or timeout:
    shortRetry()
    switchToBackupKey()
  saveHealthEvent()
```

## 6) 会话摘要策略实现示例

```ts
if SUMMARY_ENABLED and (historyTokens >= SUMMARY_TRIGGER_TOKENS
  or historyCount >= SUMMARY_TRIGGER_MESSAGES):
    summary = summarize(oldMessages, model=SUMMARY_MODEL, maxTokens=SUMMARY_MAX_TOKENS)
    saveConversationSummary(summary)
    context = [system, summary] + recentMessages(SUMMARY_KEEP_RECENT_TURNS)
else:
    context = lastN(DEFAULT_RECENT_MESSAGES)
```

## 7) 非容器化部署

- PM2：`pm2 start deploy/ecosystem.config.cjs`
- systemd：`deploy/llm-gateway.service`

## 8) 最小可运行步骤

1. `npm install`
2. 复制 `.env.example` 为 `.env` 并填写数据库与密钥
3. `npx prisma migrate dev --name init_gateway`
4. `npm run start:dev`
5. 打开 `http://localhost:3000/docs` 验证接口文档

## 9) 风险与合规建议

- 风险：上游限流策略变更、重试导致放大流量、日志泄露敏感信息。
- 合规：严格脱敏、最小权限、密钥轮换、审计留痕，不提供绕过风控方案。

## 10) 迭代路线图（v1 -> v2）

- v1：多 key 切换、会话记忆、摘要、Swagger、基础指标。
- v1.5：BullMQ 削峰、告警规则完善、压测基线。
- v2：成本/质量/时延多目标路由、租户配额中心、灰度路由。
