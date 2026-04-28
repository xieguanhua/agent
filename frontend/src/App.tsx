import { useState } from 'react';
import {
  App as AntApp,
  Alert,
  Layout,
  Menu,
  Typography,
} from 'antd';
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

function App() {
  const [tab, setTab] = useState<Tab>('keys');
  const [error, setError] = useState('');
  const [activeConversationId, setActiveConversationId] = useState('');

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
            onClick={(e) => setTab(e.key as Tab)}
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

            {tab === 'keys' ? <KeyManagementPage onError={setError} /> : null}
            {tab === 'chat' ? (
              <ChatTestPage
                onError={setError}
                activeConversationId={activeConversationId}
                onSelectConversation={setActiveConversationId}
              />
            ) : null}
            {tab === 'history' ? (
              <ConversationHistoryPage
                onError={setError}
                activeConversationId={activeConversationId}
                onSelectConversation={setActiveConversationId}
              />
            ) : null}
          </Content>
        </Layout>
      </Layout>
    </AntApp>
  );
}

export default App;
