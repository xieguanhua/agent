# LLM API 中转网关（NestJS + Prisma）

本项目基于 `nestjs-prisma-starter` 改造，目标是提供生产可用的 LLM API 中转网关骨架。

## 核心能力

- 多 API Key 管理：加权选择、会话粘性、故障切换、冷却恢复
- 会话记忆同步：长对话自动摘要（环境变量控制）
- 固定出口代理配置：`HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`
- 稳定性治理：限流、重试、熔断、降级骨架
- 可观测性：结构化日志 + Prometheus 指标 + 管理总览接口
- 文档：Swagger UI (`/docs`) + OpenAPI JSON (`/docs-json`)

## 快速启动（非 Docker）

1. 安装依赖

```bash
npm install
```

2. 配置环境变量

```bash
cp .env.example .env
```

3. 执行迁移并生成 Prisma Client

```bash
npx prisma migrate dev --name init_gateway
npx prisma generate
```

4. 启动服务

```bash
npm run start:dev
```

5. 访问文档与指标

- Swagger: `http://localhost:3000/docs`
- OpenAPI JSON: `http://localhost:3000/docs-json`
- Prometheus: `http://localhost:3000/metrics`

## API 列表

- `POST /v1/chat/completions`
- `POST /v1/conversations`
- `GET /v1/conversations/:id/messages`
- `POST /v1/admin/keys`
- `PATCH /v1/admin/keys/:id/status`
- `GET /v1/admin/metrics/overview`

## 规则生效说明

项目已内置 `.cursor/rules` 规则，默认始终生效：

- `gateway-core.mdc`：中文注释、错误码、脱敏、幂等规则
- `gateway-summary-env.mdc`：长对话摘要环境变量规则

## 部署（非容器）

- PM2 配置：`deploy/ecosystem.config.cjs`
- systemd 示例：`deploy/llm-gateway.service`

## 交付文档

完整 10 项交付说明见 `docs/gateway-blueprint.md`。
