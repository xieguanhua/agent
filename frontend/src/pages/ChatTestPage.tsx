import { useEffect, useRef, useState } from 'react';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import {
  Button,
  Card,
  Empty,
  Input,
  List,
  Popconfirm,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api } from '../api/client';
import type { ConversationSummary } from '../api/client';

interface Props {
  onError: (msg: string) => void;
  activeConversationId: string;
  onSelectConversation: (id: string) => void;
}

interface ChatItem {
  role: 'user' | 'assistant';
  content: string;
}

const CHAT_TEST_SELECTED_MODEL_KEY = 'chat-test-selected-model';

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
export function ChatTestPage({ onError, activeConversationId, onSelectConversation }: Props) {
  const [messageApi, contextHolder] = message.useMessage();
  const [conversationId, setConversationId] = useState(activeConversationId);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [provider, setProvider] = useState('');
  const [providerOptions, setProviderOptions] = useState<string[]>([]);
  const [model, setModel] = useState(() => {
    if (typeof window === 'undefined') {
      return 'gemini-1.5-flash';
    }
    return localStorage.getItem(CHAT_TEST_SELECTED_MODEL_KEY) || 'gemini-1.5-flash';
  });
  const [modelKeyword, setModelKeyword] = useState('');
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<ChatItem[]>([]);
  const [sending, setSending] = useState(false);
  const [messageLoading, setMessageLoading] = useState(false);
  const inputRef = useRef<TextAreaRef | null>(null);
  const streamCharQueueRef = useRef<string[]>([]);
  const streamFlushTimerRef = useRef<number | null>(null);
  const streamClosedRef = useRef(false);
  const streamedAssistantContentRef = useRef('');

  const stopStreamFlush = () => {
    if (streamFlushTimerRef.current !== null) {
      window.clearInterval(streamFlushTimerRef.current);
      streamFlushTimerRef.current = null;
    }
  };

  const startStreamFlush = () => {
    stopStreamFlush();
    streamFlushTimerRef.current = window.setInterval(() => {
      if (streamCharQueueRef.current.length === 0) {
        if (streamClosedRef.current) {
          stopStreamFlush();
        }
        return;
      }
      // 每帧取少量字符，形成稳定的“打字机”效果，避免整段突变。
      const chunk = streamCharQueueRef.current.splice(0, 2).join('');
      if (!chunk) return;
      setHistory((prev) => {
        const next = [...prev];
        for (let i = next.length - 1; i >= 0; i -= 1) {
          if (next[i].role === 'assistant') {
            next[i] = { ...next[i], content: `${next[i].content}${chunk}` };
            break;
          }
        }
        return next;
      });
    }, 16);
  };

  const flushQueuedStreamCharsImmediately = () => {
    if (streamCharQueueRef.current.length === 0) return;
    const remaining = streamCharQueueRef.current.join('');
    streamCharQueueRef.current = [];
    if (!remaining) return;
    streamedAssistantContentRef.current += remaining;
    setHistory((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i >= 0; i -= 1) {
        if (next[i].role === 'assistant') {
          next[i] = { ...next[i], content: `${next[i].content}${remaining}` };
          break;
        }
      }
      return next;
    });
  };

  useEffect(() => {
    return () => {
      stopStreamFlush();
    };
  }, []);

  const loadConversations = async () => {
    try {
      setConversationLoading(true);
      const rows = await api.listConversations(100);
      setConversations(rows);
      if (!activeConversationId && rows.length > 0) {
        onSelectConversation(rows[0].id);
      }
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'LIST_CONVERSATIONS_FAILED'}: ${err.message || '加载会话列表失败'}`);
    } finally {
      setConversationLoading(false);
    }
  };

  useEffect(() => {
    void loadConversations();
  }, []);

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

  useEffect(() => {
    if (!model.trim()) return;
    localStorage.setItem(CHAT_TEST_SELECTED_MODEL_KEY, model);
  }, [model]);

  useEffect(() => {
    setConversationId(activeConversationId);
    if (!activeConversationId) {
      setHistory([]);
      return;
    }
    const loadMessages = async () => {
      try {
        setMessageLoading(true);
        const messages = await api.getConversationMessages(activeConversationId, 200);
        setHistory(
          messages
            .filter((item) => item.role === 'user' || item.role === 'assistant')
            .map((item) => ({
              role: item.role as 'user' | 'assistant',
              content: item.content,
            })),
        );
      } catch (error) {
        const err = error as { code?: string; message?: string };
        onError(`${err.code || 'LOAD_MESSAGES_FAILED'}: ${err.message || '加载会话消息失败'}`);
      } finally {
        setMessageLoading(false);
      }
    };
    void loadMessages();
  }, [activeConversationId, onError]);

  const ensureConversation = async () => {
    if (conversationId) return conversationId;
    const result = await api.createConversation();
    setConversationId(result.data.id);
    onSelectConversation(result.data.id);
    messageApi.success('已自动创建会话');
    await loadConversations();
    return result.data.id;
  };

  const sendMessage = async () => {
    if (!input.trim() || !provider.trim() || !model.trim()) return;
    try {
      setSending(true);
      const cid = await ensureConversation();
      const userText = input;
      setInput('');
      streamedAssistantContentRef.current = '';
      setHistory((prev) => [
        ...prev,
        { role: 'user', content: userText },
        { role: 'assistant', content: '' },
      ]);
      streamCharQueueRef.current = [];
      streamClosedRef.current = false;
      startStreamFlush();

      await api.sendChatStream(
        {
          conversation_id: cid,
          provider,
          model,
          stream: true,
          messages: [{ role: 'user', content: userText }],
        },
        (delta) => {
          streamedAssistantContentRef.current += delta;
          streamCharQueueRef.current.push(...Array.from(delta));
        },
      );
      streamClosedRef.current = true;
      flushQueuedStreamCharsImmediately();
      const latestMessages = await api.getConversationMessages(cid, 200);
      const normalizedMessages = latestMessages
        .filter((item) => item.role === 'user' || item.role === 'assistant')
        .map((item) => ({ role: item.role as 'user' | 'assistant', content: item.content }));
      const latestAssistant = [...normalizedMessages].reverse().find((item) => item.role === 'assistant');
      const streamedAssistant = streamedAssistantContentRef.current;
      if (!latestAssistant || (streamedAssistant && latestAssistant.content.length < streamedAssistant.length)) {
      } else {
        setHistory(normalizedMessages);
      }
      await loadConversations();
    } catch (error) {
      streamClosedRef.current = true;
      flushQueuedStreamCharsImmediately();
      stopStreamFlush();
      streamCharQueueRef.current = [];
      const err = error as { code?: string; message?: string };
      const errorText = err.message || '对话调用失败';
      setHistory((prev) => {
        const next = [...prev];
        for (let i = next.length - 1; i >= 0; i -= 1) {
          if (next[i].role === 'assistant') {
            next[i] = { ...next[i], content: `错误：${errorText}` };
            return next;
          }
        }
        return [...next, { role: 'assistant', content: `错误：${errorText}` }];
      });
      messageApi.error(`发送失败：${errorText}`);
    } finally {
      streamClosedRef.current = true;
      flushQueuedStreamCharsImmediately();
      stopStreamFlush();
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const createConversation = async () => {
    const result = await api.createConversation();
    onSelectConversation(result.data.id);
    setConversationId(result.data.id);
    await loadConversations();
  };

  const selectConversation = (id: string) => {
    onSelectConversation(id);
    setConversationId(id);
  };

  const deleteConversation = async (id: string) => {
    try {
      await api.deleteConversation(id);
      messageApi.success('会话已删除');
      const next = conversations.filter((item) => item.id !== id);
      setConversations(next);
      if (activeConversationId === id) {
        const fallbackId = next[0]?.id || '';
        onSelectConversation(fallbackId);
        setConversationId(fallbackId);
        if (!fallbackId) {
          setHistory([]);
        }
      }
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'DELETE_CONVERSATION_FAILED'}: ${err.message || '删除会话失败'}`);
    }
  };

  const canSend = Boolean(input.trim() && provider.trim() && model.trim()) && !sending;

  return (
    <>
      {contextHolder}
      <div className="chat-container">
      <div className="chat-layout">
        <Card
          title="会话列表"
          extra={
            <Button size="small" onClick={createConversation}>
              新建
            </Button>
          }
          className="chat-sider-card"
        >
          <div className="conversation-list-wrap">
          <Spin spinning={conversationLoading}>
            <List
              dataSource={conversations}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无会话" /> }}
              renderItem={(item) => (
                <List.Item
                  className={item.id === activeConversationId ? 'conversation-item active' : 'conversation-item'}
                  onClick={() => selectConversation(item.id)}
                  actions={[
                    <Popconfirm
                      key="delete"
                      title="确认删除该会话？"
                      okText="删除"
                      cancelText="取消"
                      onConfirm={() => void deleteConversation(item.id)}
                    >
                      <Button danger size="small" onClick={(e) => e.stopPropagation()}>
                        删除
                      </Button>
                    </Popconfirm>,
                  ]}
                >
                  <List.Item.Meta
                    title={<span className="conversation-title">{item.id.slice(0, 12)}</span>}
                    description={<span className="conversation-desc">{item.summaryText || '暂无摘要'}</span>}
                  />
                </List.Item>
              )}
            />
          </Spin>
          </div>
        </Card>

        <Card
          title="对话测试"
          className="chat-main-card"
          extra={<Typography.Text type="secondary">Conversation: {conversationId || '自动创建'}</Typography.Text>}
        >
          <div className="chat-config-bar">
            <Space wrap>
              <span>Provider</span>
              <Select
                style={{ minWidth: 140 }}
                value={provider}
                onChange={setProvider}
                options={providerOptions.map((item) => ({ label: item, value: item }))}
              />
            </Space>
            <Space wrap>
              <span>Model</span>
              <Select
                showSearch
                style={{ width: 420 }}
                value={model}
                placeholder="选择或搜索模型"
                onSearch={setModelKeyword}
                onChange={setModel}
                filterOption={false}
                options={[
                  ...MODEL_OPTIONS.filter((item) =>
                    item.toLowerCase().includes(modelKeyword.trim().toLowerCase()),
                  ).map((item) => ({ label: item, value: item })),
                  ...(modelKeyword.trim() &&
                  !MODEL_OPTIONS.some(
                    (item) => item.toLowerCase() === modelKeyword.trim().toLowerCase(),
                  )
                    ? [{ label: `使用自定义模型：${modelKeyword.trim()}`, value: modelKeyword.trim() }]
                    : []),
                ]}
              />
            </Space>
          </div>

          <div className="chat-message-list">
            {messageLoading ? <Spin /> : null}
            {!messageLoading && history.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无消息，发送一条开始对话" />
            ) : null}
            {history.map((item, idx) => (
              <div key={`${item.role}-${idx}`} className={`chat-row ${item.role}`}>
                <div className={`chat-bubble ${item.role}`}>
                  <Tag color={item.role === 'user' ? 'blue' : 'green'}>
                    {item.role === 'user' ? '用户' : '助手'}
                  </Tag>
                  <div className="chat-bubble-content">
                    {item.role === 'assistant' ? (
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {item.content || (sending ? '...' : '')}
                      </ReactMarkdown>
                    ) : (
                      item.content || ''
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <Space.Compact className="chat-input-wrap" style={{ width: '100%', marginTop: 12 }}>
            <Input.TextArea
              ref={inputRef}
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="输入消息，Enter发送，Shift+Enter换行"
              onPressEnter={(e) => {
                if (!e.shiftKey) {
                  e.preventDefault();
                  if (canSend) void sendMessage();
                }
              }}
            />
            <Button type="primary" loading={sending} disabled={!canSend} onClick={() => void sendMessage()}>
              发送
            </Button>
          </Space.Compact>
        </Card>
      </div>
      </div>
    </>
  );
}
