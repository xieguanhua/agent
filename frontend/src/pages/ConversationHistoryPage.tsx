import { useEffect, useState } from 'react';
import { Card, Empty, Input, List, Space, Spin, Tag, Typography } from 'antd';
import { api } from '../api/client';
import type { ConversationSummary } from '../api/client';

interface Props {
  onError: (msg: string) => void;
  activeConversationId: string;
  onSelectConversation: (id: string) => void;
}

export function ConversationHistoryPage({
  onError,
  activeConversationId,
  onSelectConversation,
}: Props) {
  const [conversationId, setConversationId] = useState(activeConversationId);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [messages, setMessages] = useState<
    Array<{ id: string; role: string; content: string; createdAt: string }>
  >([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const loadConversations = async () => {
    try {
      setLoadingConversations(true);
      const rows = await api.listConversations(100);
      setConversations(rows);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'LIST_CONVERSATIONS_FAILED'}: ${err.message || '会话列表查询失败'}`);
    } finally {
      setLoadingConversations(false);
    }
  };

  const loadMessages = async (id: string) => {
    if (!id.trim()) return;
    try {
      setLoadingMessages(true);
      const rows = await api.getConversationMessages(id.trim(), 200);
      setMessages(rows);
      onSelectConversation(id);
      setConversationId(id);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'HISTORY_FAILED'}: ${err.message || '查询失败'}`);
    } finally {
      setLoadingMessages(false);
    }
  };

  useEffect(() => {
    void loadConversations();
  }, []);

  useEffect(() => {
    if (activeConversationId) {
      void loadMessages(activeConversationId);
    }
  }, [activeConversationId]);

  return (
    <div className="chat-layout">
      <Card title="会话列表" className="chat-sider-card">
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input.Search
            value={conversationId}
            onChange={(e) => setConversationId(e.target.value)}
            onSearch={(value) => void loadMessages(value)}
            placeholder="输入 conversation_id 查询"
          />
          <Spin spinning={loadingConversations}>
            <List
              dataSource={conversations}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无会话" /> }}
              renderItem={(item) => (
                <List.Item
                  className={item.id === activeConversationId ? 'conversation-item active' : 'conversation-item'}
                  onClick={() => void loadMessages(item.id)}
                >
                  <List.Item.Meta
                    title={item.id.slice(0, 12)}
                    description={item.summaryText || '暂无摘要'}
                  />
                </List.Item>
              )}
            />
          </Spin>
        </Space>
      </Card>
      <Card title="会话详情" className="chat-main-card">
        <Spin spinning={loadingMessages}>
          {messages.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无消息" /> : null}
          <Space direction="vertical" style={{ width: '100%' }}>
            {messages.map((item) => (
              <div key={item.id} className="chat-bubble">
                <Space>
                  <Tag>{item.role}</Tag>
                  <Typography.Text type="secondary">
                    {new Date(item.createdAt).toLocaleString()}
                  </Typography.Text>
                </Space>
                <Typography.Paragraph style={{ marginBottom: 0 }}>
                  {item.content}
                </Typography.Paragraph>
              </div>
            ))}
          </Space>
        </Spin>
      </Card>
    </div>
  );
}
