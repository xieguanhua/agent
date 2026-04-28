import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api/client';

interface Props {
  onError: (msg: string) => void;
}

interface ChatItem {
  role: 'user' | 'assistant';
  content: string;
}

const MODEL_OPTIONS = [
  // OpenAI
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4.1-nano',
  'gpt-4-turbo',
  'gpt-4',
  'gpt-4-32k',
  'gpt-4o',
  'gpt-4o-mini',
  'chatgpt-4o-latest',
  'gpt-3.5-turbo',
  'text-embedding-3-large',
  'text-embedding-3-small',
  'text-embedding-ada-002',
  'o1',
  'o1-preview',
  'o1-mini',
  'o3',
  'o3-mini',
  'o4-mini',
  // xAI
  'grok-2',
  'grok-2-latest',
  'grok-2-vision',
  // DeepSeek
  'deepseek-chat',
  'deepseek-reasoner',
  // Qwen
  'qwen-max',
  'qwen-plus',
  'qwen-turbo',
  'qwen-long',
  // Moonshot
  'moonshot-v1-8k',
  'moonshot-v1-32k',
  'moonshot-v1-128k',
  // MiniMax
  'abab6.5-chat',
  'abab6.5s-chat',
  // Zhipu
  'glm-4',
  'glm-4-plus',
  'glm-4-air',
  'glm-4-long',
  // Baichuan
  'Baichuan4',
  'Baichuan3-Turbo',
  // Anthropic
  'claude-3-7-sonnet-latest',
  'claude-3-7-sonnet',
  'claude-3-5-sonnet-latest',
  'claude-3-5-sonnet',
  'claude-3-5-haiku-latest',
  'claude-3-5-haiku',
  'claude-3-haiku',
  'claude-3-opus',
  // Meta Llama
  'llama-3.3-70b-instruct',
  'llama-3.1-405b-instruct',
  'llama-3.1-70b-instruct',
  'llama-3.1-8b-instruct',
  'llama-3-70b-instruct',
  'llama-3-8b-instruct',
  // Mistral
  'mistral-large-latest',
  'mistral-medium-latest',
  'mistral-small-latest',
  'codestral-latest',
  // Cohere
  'command-r-plus',
  'command-r',
  // Gemini
  'gemini-3-flash-preview',
  'gemini-3.1-pro-preview',
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash-thinking-exp',
  'gemini-2.0-pro',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-exp-1206',
  'gemini-pro',
  'gemini-1.5-pro',
  'gemini-1.5-flash',
  'gemini-1.0-pro',
  // Perplexity
  'sonar-reasoning-pro',
  'sonar-reasoning',
  'sonar-pro',
  'sonar',
] as const;
const CUSTOM_OPTION = '__custom__';

export function ChatTestPage({ onError }: Props) {
  const [conversationId, setConversationId] = useState('');
  const [provider, setProvider] = useState('');
  const [providerOptions, setProviderOptions] = useState<string[]>([]);
  const [model, setModel] = useState('gemini-1.5-flash');
  const [modelSelect, setModelSelect] = useState<string>('gemini-1.5-flash');
  const [modelSearch, setModelSearch] = useState('');
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<ChatItem[]>([]);
  const [sending, setSending] = useState(false);
  const [statusHint, setStatusHint] = useState('');
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const filteredModels = useMemo(() => {
    const keyword = modelSearch.trim().toLowerCase();
    if (!keyword) return MODEL_OPTIONS;
    return MODEL_OPTIONS.filter((item) => item.toLowerCase().includes(keyword));
  }, [modelSearch]);

  useEffect(() => {
    const loadProviders = async () => {
      try {
        const providers = await api.listProviders();
        setProviderOptions(providers);
        if (providers.length > 0) {
          setProvider((prev) => (prev && providers.includes(prev) ? prev : providers[0]));
        }
      } catch (error) {
        const err = error as { code?: string; message?: string };
        onError(`${err.code || 'LIST_PROVIDERS_FAILED'}: ${err.message || '加载 Provider 列表失败'}`);
      }
    };
    void loadProviders();
  }, [onError]);

  const ensureConversation = async () => {
    if (conversationId) return conversationId;
    const result = await api.createConversation();
    setConversationId(result.data.id);
    setStatusHint('已自动创建会话 ID，可继续多轮对话。');
    return result.data.id;
  };

  const sendMessage = async () => {
    if (!input.trim() || !provider.trim() || !model.trim()) return;
    try {
      setSending(true);
      setStatusHint('');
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
      setStatusHint('发送成功');
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'CHAT_FAILED'}: ${err.message || '对话调用失败'}`);
      setStatusHint('发送失败，请检查 Key、Provider 与 Model 是否匹配。');
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const onSend = async (event: FormEvent) => {
    event.preventDefault();
    await sendMessage();
  };

  const onModelSelectChange = (value: string) => {
    setModelSelect(value);
    if (value !== CUSTOM_OPTION) {
      setModel(value);
    }
  };

  const copyConversationId = async () => {
    if (!conversationId) return;
    await navigator.clipboard.writeText(conversationId);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const clearHistory = () => {
    setHistory([]);
    setStatusHint('已清空当前会话视图（不会删除数据库历史）。');
  };

  const canSend = Boolean(input.trim() && provider.trim() && model.trim()) && !sending;

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>对话测试</h2>
        <div className="panel-head-actions">
          <button type="button" onClick={clearHistory} disabled={!history.length}>
            清空视图
          </button>
          <button type="button" onClick={() => inputRef.current?.focus()}>
            聚焦输入框
          </button>
        </div>
      </div>

      {statusHint ? <div className="hint-banner">{statusHint}</div> : null}

      <div className="grid chat-config-grid">
        <label>
          Conversation ID（可选）
          <input
            value={conversationId}
            onChange={(e) => setConversationId(e.target.value)}
            placeholder="留空时自动创建"
          />
          <div className="inline-actions">
            <button type="button" onClick={copyConversationId} disabled={!conversationId}>
              {copied ? '已复制' : '复制'}
            </button>
          </div>
        </label>
        <label>
          Provider
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            disabled={providerOptions.length === 0}
          >
            {providerOptions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
            {providerOptions.length === 0 ? <option value="">暂无 Provider（先新增 Key）</option> : null}
          </select>
        </label>
        <label>
          Model（支持搜索）
          <input
            value={modelSearch}
            onChange={(e) => setModelSearch(e.target.value)}
            placeholder="搜索模型，如 gpt / gemini / claude"
          />
          <select value={modelSelect} onChange={(e) => onModelSelectChange(e.target.value)}>
            {filteredModels.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
            {filteredModels.length === 0 ? (
              <option value="" disabled>
                无匹配结果，请使用自定义输入
              </option>
            ) : null}
            <option value={CUSTOM_OPTION}>自定义输入...</option>
          </select>
          <small className="hint">候选数量：{filteredModels.length}</small>
          {modelSelect === CUSTOM_OPTION ? (
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="输入任意 model"
            />
          ) : null}
        </label>
      </div>

      <form onSubmit={onSend} className="chat-form">
        <textarea
          ref={inputRef}
          rows={4}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入测试问题，按 Enter 可提交（Shift + Enter 换行）"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (canSend) {
                void sendMessage();
              }
            }
          }}
        />
        <button type="submit" disabled={!canSend}>
          {sending ? '发送中...' : '发送'}
        </button>
      </form>

      <div className="chat-box">
        {!history.length ? <p className="empty-state">暂无对话，先发送一条消息开始测试。</p> : null}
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
