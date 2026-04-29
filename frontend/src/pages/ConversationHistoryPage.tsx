import { useEffect, useMemo, useState } from 'react';
import { Button, Card, Empty, Input, List, Popconfirm, Space, Spin, Tag, Typography, message } from 'antd';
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
  const [messageApi, contextHolder] = message.useMessage();
  const [conversationId, setConversationId] = useState(activeConversationId);
  const [searchKeyword, setSearchKeyword] = useState('');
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
        if (fallbackId) {
          await loadMessages(fallbackId);
        } else {
          setMessages([]);
        }
      }
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'DELETE_CONVERSATION_FAILED'}: ${err.message || '删除会话失败'}`);
    }
  };

  useEffect(() => {
    void loadConversations();
  }, []);

  useEffect(() => {
    if (activeConversationId) {
      void loadMessages(activeConversationId);
      setConversationId(activeConversationId);
    }
  }, [activeConversationId]);

  const filteredConversations = useMemo(() => {
    const keyword = searchKeyword.trim().toLowerCase();
    if (!keyword) return conversations;
    return conversations.filter(
      (item) =>
        item.id.toLowerCase().includes(keyword) ||
        (item.summaryText || '').toLowerCase().includes(keyword),
    );
  }, [conversations, searchKeyword]);

  return (
    <>
      {contextHolder}
  <div className="chat-container">
  <div className="chat-layout">
        <Card title="会话列表" className="chat-sider-card">
          <Space orientation="vertical" style={{ width: '100%' }}>
            <Input.Search
              value={conversationId}
              onChange={(e) => setConversationId(e.target.value)}
              onSearch={(value) => {
                const id = value.trim();
                if (!id) return;
                void loadMessages(id);
              }}
              placeholder="输入 conversation_id 回车查看"
            />
            <Input
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="筛选会话列表（ID/摘要）"
            />
            <div className="conversation-list-wrap">
              <Spin spinning={loadingConversations}>
                <List
                  dataSource={filteredConversations}
                  locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无会话" /> }}
                  renderItem={(item) => (
                    <List.Item
                      className={item.id === activeConversationId ? 'conversation-item active' : 'conversation-item'}
                      onClick={() => void loadMessages(item.id)}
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
          </Space>
        </Card>
        <Card title="会话详情" className="chat-main-card">
          <Spin spinning={loadingMessages}>
            {messages.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无消息" /> : null}
            <Space orientation="vertical" style={{ width: '100%' }}>
              {messages.map((item) => (
                <div key={item.id} className={`chat-bubble history-${item.role}`}>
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
  </div>
    </>
  );
}
