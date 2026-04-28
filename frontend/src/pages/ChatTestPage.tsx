import { useEffect, useMemo, useRef, useState } from 'react';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import {
  Button,
  Card,
  Empty,
  Input,
  List,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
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

export function ChatTestPage({ onError, activeConversationId, onSelectConversation }: Props) {
  const [messageApi, contextHolder] = message.useMessage();
  const [conversationId, setConversationId] = useState(activeConversationId);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [provider, setProvider] = useState('');
  const [providerOptions, setProviderOptions] = useState<string[]>([]);
  const [model, setModel] = useState('gemini-1.5-flash');
  const [modelSelect, setModelSelect] = useState<string>('gemini-1.5-flash');
  const [modelSearch, setModelSearch] = useState('');
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<ChatItem[]>([]);
  const [sending, setSending] = useState(false);
  const [messageLoading, setMessageLoading] = useState(false);
  const inputRef = useRef<TextAreaRef | null>(null);

  const filteredModels = useMemo(() => {
    const keyword = modelSearch.trim().toLowerCase();
    if (!keyword) return MODEL_OPTIONS;
    return MODEL_OPTIONS.filter((item) => item.toLowerCase().includes(keyword));
  }, [modelSearch]);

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
      setHistory((prev) => [
        ...prev,
        { role: 'user', content: userText },
        { role: 'assistant', content: '' },
      ]);

      await api.sendChatStream(
        {
          conversation_id: cid,
          model,
          stream: true,
          messages: [{ role: 'user', content: userText }],
        },
        (delta) => {
          setHistory((prev) => {
            const next = [...prev];
            for (let i = next.length - 1; i >= 0; i -= 1) {
              if (next[i].role === 'assistant') {
                next[i] = { ...next[i], content: `${next[i].content}${delta}` };
                break;
              }
            }
            return next;
          });
        },
      );
      messageApi.success('发送成功');
      await loadConversations();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'CHAT_FAILED'}: ${err.message || '对话调用失败'}`);
      messageApi.error('发送失败，请检查 Key、Provider 与 Model 是否匹配。');
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const onModelSelectChange = (value: string) => {
    setModelSelect(value);
    if (value !== CUSTOM_OPTION) {
      setModel(value);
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

  const canSend = Boolean(input.trim() && provider.trim() && model.trim()) && !sending;

  return (
    <>
      {contextHolder}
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
          <Spin spinning={conversationLoading}>
            <List
              dataSource={conversations}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无会话" /> }}
              renderItem={(item) => (
                <List.Item
                  className={item.id === activeConversationId ? 'conversation-item active' : 'conversation-item'}
                  onClick={() => selectConversation(item.id)}
                >
                  <List.Item.Meta
                    title={item.id.slice(0, 12)}
                    description={item.summaryText || '暂无摘要'}
                  />
                </List.Item>
              )}
            />
          </Spin>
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
              <Input
                style={{ width: 260 }}
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder="搜索模型"
              />
              <Select
                style={{ width: 280 }}
                value={modelSelect}
                onChange={onModelSelectChange}
                options={[
                  ...filteredModels.map((item) => ({ label: item, value: item })),
                  { label: '自定义输入...', value: CUSTOM_OPTION },
                ]}
              />
              {modelSelect === CUSTOM_OPTION ? (
                <Input
                  style={{ width: 260 }}
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="输入任意 model"
                />
              ) : null}
            </Space>
          </div>

          <div className="chat-message-list">
            {messageLoading ? <Spin /> : null}
            {!messageLoading && history.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无消息，发送一条开始对话" />
            ) : null}
            {history.map((item, idx) => (
              <div key={`${item.role}-${idx}`} className={`chat-bubble ${item.role}`}>
                <Tag color={item.role === 'user' ? 'blue' : 'green'}>
                  {item.role === 'user' ? '用户' : '助手'}
                </Tag>
                <div>{item.content || (sending && item.role === 'assistant' ? '...' : '')}</div>
              </div>
            ))}
          </div>

          <Space.Compact style={{ width: '100%', marginTop: 12 }}>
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
    </>
  );
}
