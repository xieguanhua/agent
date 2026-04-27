import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api/client';

interface Props {
  onError: (msg: string) => void;
}

export function ConversationHistoryPage({ onError }: Props) {
  const [conversationId, setConversationId] = useState('');
  const [messages, setMessages] = useState<
    Array<{ id: string; role: string; content: string; createdAt: string }>
  >([]);
  const [loading, setLoading] = useState(false);

  const onSearch = async (event: FormEvent) => {
    event.preventDefault();
    if (!conversationId.trim()) return;
    try {
      setLoading(true);
      const rows = await api.getConversationMessages(conversationId.trim(), 100);
      setMessages(rows);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'HISTORY_FAILED'}: ${err.message || '查询失败'}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="panel">
      <h2>会话记录</h2>
      <form onSubmit={onSearch} className="inline-form">
        <input
          value={conversationId}
          onChange={(e) => setConversationId(e.target.value)}
          placeholder="输入 conversation_id"
        />
        <button type="submit" disabled={loading}>
          {loading ? '查询中...' : '查询'}
        </button>
      </form>
      <div className="history-list">
        {messages.map((item) => (
          <div key={item.id} className="history-item">
            <div className="meta">
              <strong>{item.role}</strong> · {new Date(item.createdAt).toLocaleString()}
            </div>
            <pre>{item.content}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}
