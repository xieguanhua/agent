export interface ApiError {
  code: string;
  message: string;
}

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ||
  'http://127.0.0.1:3000';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    ...init,
  });

  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) {
    const error: ApiError = {
      code: body?.error?.code || 'UNKNOWN_ERROR',
      message: body?.error?.message || `请求失败: ${response.status}`,
    };
    throw error;
  }
  return body as T;
}

export type KeyStatus = 'active' | 'cooldown' | 'disabled';

export interface AdminKey {
  id: string;
  name?: string | null;
  provider: string;
  apiKeyMask: string;
  status: KeyStatus;
  weight: number;
  rpmLimit?: number | null;
  tpmLimit?: number | null;
  dailyLimit?: number | null;
  createdAt: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface ModelListResponse {
  provider: string;
  models: string[];
}

export interface ConversationSummary {
  id: string;
  summaryText?: string | null;
  createdAt: string;
  updatedAt: string;
}

function extractDeltaFromUpstreamPayload(parsed: unknown): string {
  if (Array.isArray(parsed)) {
    return parsed.map((item) => extractDeltaFromUpstreamPayload(item)).join('');
  }
  if (!parsed || typeof parsed !== 'object') return '';
  const data = parsed as {
    choices?: Array<{ delta?: { content?: string } }>;
    type?: string;
    delta?: { text?: string };
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    response?: {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
  };

  const openaiDelta = data.choices?.[0]?.delta?.content;
  if (openaiDelta) return openaiDelta;

  if (data.type === 'content_block_delta' && data.delta?.text) {
    return data.delta.text;
  }

  const geminiCandidates = data.candidates || data.response?.candidates || [];
  const geminiText = geminiCandidates
    .flatMap((item) => item.content?.parts || [])
    .map((item) => item.text || '')
    .join('');
  return geminiText;
}

function extractSseDataPayload(event: string): string | null {
  const lines = event
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
  const dataLines = lines.filter((item) => item.startsWith('data:'));
  if (!dataLines.length) return null;
  const data = dataLines
    .map((line) => line.replace(/^data:\s*/, '').trim())
    .join('\n');
  return data || null;
}

function extractSseErrorMessage(parsed: unknown): string {
  if (!parsed || typeof parsed !== 'object') return '';
  const data = parsed as {
    error?: string | { message?: string };
    message?: string;
  };
  if (typeof data.error === 'string') return data.error;
  if (data.error && typeof data.error === 'object')
    return data.error.message || '';
  return data.message || '';
}

export const api = {
  listKeys: async () => {
    const result = await request<{ data: AdminKey[] }>('/v1/admin/keys');
    return result.data;
  },
  createKey: async (payload: {
    name: string;
    provider: string;
    api_key: string;
    weight?: number;
    rpm_limit?: number;
    tpm_limit?: number;
    daily_limit?: number;
  }) => {
    return request<{ data: AdminKey }>('/v1/admin/keys', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  updateKey: async (
    id: string,
    payload: {
      name?: string;
      provider?: string;
      api_key?: string;
      weight?: number;
      rpm_limit?: number;
      tpm_limit?: number;
      daily_limit?: number;
    },
  ) => {
    return request<{ data: AdminKey }>(`/v1/admin/keys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },
  updateKeyStatus: async (id: string, status: KeyStatus) => {
    return request<{ data: AdminKey }>(`/v1/admin/keys/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },
  deleteKey: async (id: string) => {
    return request<{ data: AdminKey }>(`/v1/admin/keys/${id}`, {
      method: 'DELETE',
    });
  },
  createConversation: async (payload?: {
    tenantId?: string;
    userId?: string;
  }) => {
    return request<{ data: { id: string } }>('/v1/conversations', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },
  sendChat: async (payload: {
    conversation_id: string;
    provider?: string;
    model: string;
    stream: boolean;
    messages: ChatMessage[];
  }) => {
    return request<{
      id: string;
      conversation_id: string;
      choices: Array<{
        index: number;
        message: { role: string; content: string };
      }>;
    }>('/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  sendChatStream: async (
    payload: {
      conversation_id: string;
      provider?: string;
      model: string;
      stream: boolean;
      messages: ChatMessage[];
    },
    onDelta: (delta: string) => void,
  ) => {
    const response = await fetch(`${API_BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, stream: true }),
    });

    if (!response.ok) {
      const text = await response.text();
      const body = text ? JSON.parse(text) : {};
      const error: ApiError = {
        code: body?.error?.code || 'UNKNOWN_ERROR',
        message: body?.error?.message || `请求失败: ${response.status}`,
      };
      throw error;
    }

    if (!response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    const processSseEvent = (event: string): boolean => {
      const data = extractSseDataPayload(event);
      if (!data) return false;
      if (data === '[DONE]') return true;
      const parsed = JSON.parse(data) as unknown;
      const errorMessage = extractSseErrorMessage(parsed);
      if (errorMessage) {
        throw {
          code: 'CHAT_STREAM_ERROR',
          message: errorMessage,
        } as ApiError;
      }
      const delta = extractDeltaFromUpstreamPayload(parsed);
      if (delta) {
        onDelta(delta);
      }
      return false;
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || '';

      for (const event of events) {
        const doneByEvent = processSseEvent(event);
        if (doneByEvent) return;
      }
    }
    if (buffer.trim()) {
      processSseEvent(buffer);
    }
  },
  listModels: async (provider?: string) => {
    const query = provider ? `?provider=${encodeURIComponent(provider)}` : '';
    const result = await request<{ data: ModelListResponse }>(
      `/v1/chat/models${query}`,
    );
    return result.data;
  },
  listProviders: async () => {
    const result = await request<{ data: string[] }>('/v1/chat/providers');
    return result.data;
  },
  listConversations: async (limit = 100) => {
    const result = await request<{ data: ConversationSummary[] }>(
      `/v1/conversations?limit=${limit}`,
    );
    return result.data;
  },
  deleteConversation: async (conversationId: string) => {
    const result = await request<{ data: { id: string } }>(
      `/v1/conversations/${conversationId}`,
      {
        method: 'DELETE',
      },
    );
    return result.data;
  },
  getConversationMessages: async (conversationId: string, limit = 100) => {
    const result = await request<{
      data: Array<{
        id: string;
        role: string;
        content: string;
        createdAt: string;
      }>;
    }>(`/v1/conversations/${conversationId}/messages?limit=${limit}`);
    return result.data;
  },
};
