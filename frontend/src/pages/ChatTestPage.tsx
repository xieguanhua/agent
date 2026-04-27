import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api/client';

interface Props {
  onError: (msg: string) => void;
}

interface ChatItem {
  role: 'user' | 'assistant';
  content: string;
}

export function ChatTestPage({ onError }: Props) {
  const [conversationId, setConversationId] = useState('');
  const [model, setModel] = useState('gemini-1.5-flash');
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<ChatItem[]>([]);
  const [sending, setSending] = useState(false);

  const ensureConversation = async () => {
    if (conversationId) return conversationId;
    const result = await api.createConversation();
    setConversationId(result.data.id);
    return result.data.id;
  };

  const onSend = async (event: FormEvent) => {
    event.preventDefault();
    if (!input.trim()) return;
    try {
      setSending(true);
      const cid = await ensureConversation();
      const userText = input;
      setInput('');
      setHistory((prev) => [...prev, { role: 'user', content: userText }]);

      const response = await api.sendChat({
        conversation_id: cid,
        model,
        stream: false,
        messages: [{ role: 'user', content: userText }],
      });
      const assistant = response.choices?.[0]?.message?.content || '(空响应)';
      setHistory((prev) => [...prev, { role: 'assistant', content: assistant }]);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'CHAT_FAILED'}: ${err.message || '对话调用失败'}`);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="panel">
      <h2>对话测试</h2>
      <div className="grid">
        <label>
          Conversation ID
          <input value={conversationId} onChange={(e) => setConversationId(e.target.value)} />
        </label>
        <label>
          Model
          <input value={model} onChange={(e) => setModel(e.target.value)} />
        </label>
      </div>

      <form onSubmit={onSend} className="chat-form">
        <textarea
          rows={4}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入测试问题..."
        />
        <button type="submit" disabled={sending}>
          {sending ? '发送中...' : '发送'}
        </button>
      </form>

      <div className="chat-box">
        {history.map((item, idx) => (
          <div key={`${item.role}-${idx}`} className={`msg ${item.role}`}>
            <strong>{item.role === 'user' ? '用户' : '助手'}：</strong>
            <span>{item.content}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
