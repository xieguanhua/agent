-- llm_keys
CREATE TABLE IF NOT EXISTS llm_keys (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  api_key_cipher TEXT NOT NULL,
  api_key_mask TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  weight INTEGER NOT NULL DEFAULT 1,
  health_score DOUBLE PRECISION NOT NULL DEFAULT 100,
  last_error TEXT,
  cooldown_until TIMESTAMPTZ,
  rpm_limit INTEGER,
  tpm_limit INTEGER,
  daily_limit INTEGER,
  daily_used INTEGER NOT NULL DEFAULT 0,
  fail_count INTEGER NOT NULL DEFAULT 0,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_llm_keys_provider_status ON llm_keys(provider, status);
CREATE INDEX IF NOT EXISTS idx_llm_keys_cooldown_until ON llm_keys(cooldown_until);

-- conversations
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT,
  user_id TEXT,
  sticky_key_id TEXT,
  summary_text TEXT,
  summary_updated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_tenant_id ON conversations(tenant_id);
CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON conversations(user_id);

-- messages
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  token_usage INTEGER,
  model TEXT,
  provider TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created_at ON messages(conversation_id, created_at);

-- usage_logs
CREATE TABLE IF NOT EXISTS usage_logs (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  tenant_id TEXT,
  user_id TEXT,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  key_id TEXT REFERENCES llm_keys(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status_code INTEGER NOT NULL,
  degraded BOOLEAN NOT NULL DEFAULT FALSE,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usage_logs_created_at ON usage_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_usage_logs_provider_model ON usage_logs(provider, model);

-- key_health_events
CREATE TABLE IF NOT EXISTS key_health_events (
  id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL REFERENCES llm_keys(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  status_code INTEGER,
  error_code TEXT,
  message TEXT,
  backoff_seconds INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_key_health_events_key_id_created_at ON key_health_events(key_id, created_at);
