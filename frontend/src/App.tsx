import { useEffect, useMemo, useState } from 'react';
import {
  App as AntApp,
  Alert,
  Layout,
  Menu,
  Typography,
} from 'antd';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  HistoryOutlined,
  KeyOutlined,
  MessageOutlined,
} from '@ant-design/icons';
import { ChatTestPage } from './pages/ChatTestPage';
import { ConversationHistoryPage } from './pages/ConversationHistoryPage';
import { KeyManagementPage } from './pages/KeyManagementPage';

type Tab = 'keys' | 'chat' | 'history';
const { Header, Sider, Content } = Layout;
const TAB_ROUTE_MAP: Record<Tab, string> = {
  keys: '/keys',
  chat: '/chat',
  history: '/history',
};
const ROUTE_TAB_MAP: Record<string, Tab> = {
  '/keys': 'keys',
  '/chat': 'chat',
  '/history': 'history',
};
const ACTIVE_CONVERSATION_ID_STORAGE_KEY = 'active-conversation-id';

function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [activeConversationId, setActiveConversationId] = useState(() => {
    if (typeof window === 'undefined') return '';
    return localStorage.getItem(ACTIVE_CONVERSATION_ID_STORAGE_KEY) || '';
  });
  const tab = useMemo<Tab>(() => ROUTE_TAB_MAP[location.pathname] || 'keys', [location.pathname]);

  useEffect(() => {
    if (activeConversationId) {
      localStorage.setItem(ACTIVE_CONVERSATION_ID_STORAGE_KEY, activeConversationId);
      return;
    }
    localStorage.removeItem(ACTIVE_CONVERSATION_ID_STORAGE_KEY);
  }, [activeConversationId]);

  return (
    <AntApp>
      <Layout className="app-layout">
        <Sider width={220} theme="light" className="app-sider">
          <div className="brand">LLM Gateway</div>
          <Menu
            mode="inline"
            selectedKeys={[tab]}
            items={[
              { key: 'keys', icon: <KeyOutlined />, label: 'Key 管理' },
              { key: 'chat', icon: <MessageOutlined />, label: '对话测试' },
              { key: 'history', icon: <HistoryOutlined />, label: '会话记录' },
            ]}
            onClick={(e) => navigate(TAB_ROUTE_MAP[e.key as Tab] || '/keys')}
          />
        </Sider>
        <Layout>
          <Header className="app-header">
            <Typography.Title level={4} style={{ margin: 0 }}>
              {tab === 'keys' ? 'Key 管理' : tab === 'chat' ? '对话测试' : '会话记录'}
            </Typography.Title>
          </Header>
          <Content className="app-content">
            {error ? (
              <Alert
                type="error"
                showIcon
                closable
                message="请求异常"
                description={error}
                onClose={() => setError('')}
                style={{ marginBottom: 12 }}
              />
            ) : null}

            <Routes>
              <Route path="/" element={<Navigate to="/keys" replace />} />
              <Route path="/keys" element={<KeyManagementPage onError={setError} />} />
              <Route
                path="/chat"
                element={
                  <ChatTestPage
                    onError={setError}
                    activeConversationId={activeConversationId}
                    onSelectConversation={setActiveConversationId}
                  />
                }
              />
              <Route
                path="/history"
                element={
                  <ConversationHistoryPage
                    onError={setError}
                    activeConversationId={activeConversationId}
                    onSelectConversation={setActiveConversationId}
                  />
                }
              />
              <Route path="*" element={<Navigate to="/keys" replace />} />
            </Routes>
          </Content>
        </Layout>
      </Layout>
    </AntApp>
  );
}

export default App;
