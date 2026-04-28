export interface ApiError {
  code: string;
  message: string;
}

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') || 'http://127.0.0.1:3000';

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

export const api = {
  listKeys: async () => {
    const result = await request<{ data: AdminKey[] }>('/v1/admin/keys');
    return result.data;
  },
  createKey: async (payload: {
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
  createConversation: async (payload?: { tenantId?: string; userId?: string }) => {
    return request<{ data: { id: string } }>('/v1/conversations', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },
  sendChat: async (payload: {
    conversation_id: string;
    model: string;
    stream: boolean;
    messages: ChatMessage[];
  }) => {
    return request<{
      id: string;
      conversation_id: string;
      choices: Array<{ index: number; message: { role: string; content: string } }>;
    }>('/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  sendChatStream: async (
    payload: {
      conversation_id: string;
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

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop() || '';

      for (const event of events) {
        const line = event
          .split('\n')
          .find((item) => item.startsWith('data:'));
        if (!line) continue;
        const data = line.replace(/^data:\s*/, '').trim();
        if (data === '[DONE]') return;
        const parsed = JSON.parse(data) as { delta?: string };
        if (parsed.delta) onDelta(parsed.delta);
      }
    }
  },
  listModels: async (provider?: string) => {
    const query = provider ? `?provider=${encodeURIComponent(provider)}` : '';
    const result = await request<{ data: ModelListResponse }>(`/v1/chat/models${query}`);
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
    const result = await request<{ data: { id: string } }>(`/v1/conversations/${conversationId}`, {
      method: 'DELETE',
    });
    return result.data;
  },
  getConversationMessages: async (conversationId: string, limit = 100) => {
    const result = await request<{ data: Array<{ id: string; role: string; content: string; createdAt: string }> }>(
      `/v1/conversations/${conversationId}/messages?limit=${limit}`,
    );
    return result.data;
  },
};
