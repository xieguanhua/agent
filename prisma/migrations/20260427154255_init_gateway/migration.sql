/*
  Warnings:

  - You are about to drop the `Post` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `User` table. If the table is not empty, all the data it contains will be lost.

*/
-- CreateEnum
CREATE TYPE "KeyStatus" AS ENUM ('active', 'cooldown', 'disabled');

-- CreateEnum
CREATE TYPE "MessageRole" AS ENUM ('user', 'assistant', 'system', 'summary');

-- CreateEnum
CREATE TYPE "HealthEventType" AS ENUM ('success', 'rate_limited', 'unauthorized', 'upstream_error', 'timeout', 'manual_disable', 'recovered');

-- DropForeignKey
ALTER TABLE "Post" DROP CONSTRAINT "Post_authorId_fkey";

-- DropTable
DROP TABLE "Post";

-- DropTable
DROP TABLE "User";

-- DropEnum
DROP TYPE "Role";

-- CreateTable
CREATE TABLE "llm_keys" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "api_key_cipher" TEXT NOT NULL,
    "api_key_mask" TEXT NOT NULL,
    "status" "KeyStatus" NOT NULL DEFAULT 'active',
    "weight" INTEGER NOT NULL DEFAULT 1,
    "health_score" DOUBLE PRECISION NOT NULL DEFAULT 100,
    "last_error" TEXT,
    "cooldown_until" TIMESTAMP(3),
    "rpm_limit" INTEGER,
    "tpm_limit" INTEGER,
    "daily_limit" INTEGER,
    "daily_used" INTEGER NOT NULL DEFAULT 0,
    "fail_count" INTEGER NOT NULL DEFAULT 0,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "llm_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "user_id" TEXT,
    "sticky_key_id" TEXT,
    "summary_text" TEXT,
    "summary_updated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "role" "MessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "token_usage" INTEGER,
    "model" TEXT,
    "provider" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_logs" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "idempotency_key" TEXT,
    "tenant_id" TEXT,
    "user_id" TEXT,
    "conversation_id" TEXT,
    "key_id" TEXT,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "total_tokens" INTEGER NOT NULL DEFAULT 0,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    "status_code" INTEGER NOT NULL,
    "degraded" BOOLEAN NOT NULL DEFAULT false,
    "error_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_health_events" (
    "id" TEXT NOT NULL,
    "key_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "event_type" "HealthEventType" NOT NULL,
    "status_code" INTEGER,
    "error_code" TEXT,
    "message" TEXT,
    "backoff_seconds" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_health_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_llm_keys_provider_status" ON "llm_keys"("provider", "status");

-- CreateIndex
CREATE INDEX "idx_llm_keys_cooldown_until" ON "llm_keys"("cooldown_until");

-- CreateIndex
CREATE INDEX "idx_conversations_tenant_id" ON "conversations"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_conversations_user_id" ON "conversations"("user_id");

-- CreateIndex
CREATE INDEX "idx_messages_conversation_created_at" ON "messages"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_usage_logs_created_at" ON "usage_logs"("created_at");

-- CreateIndex
CREATE INDEX "idx_usage_logs_provider_model" ON "usage_logs"("provider", "model");

-- CreateIndex
CREATE UNIQUE INDEX "uq_usage_logs_idempotency_key" ON "usage_logs"("idempotency_key");

-- CreateIndex
CREATE INDEX "idx_key_health_events_key_id_created_at" ON "key_health_events"("key_id", "created_at");

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_logs" ADD CONSTRAINT "usage_logs_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_logs" ADD CONSTRAINT "usage_logs_key_id_fkey" FOREIGN KEY ("key_id") REFERENCES "llm_keys"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_health_events" ADD CONSTRAINT "key_health_events_key_id_fkey" FOREIGN KEY ("key_id") REFERENCES "llm_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
