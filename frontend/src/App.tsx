import { useState } from 'react';
import { ChatTestPage } from './pages/ChatTestPage';
import { ConversationHistoryPage } from './pages/ConversationHistoryPage';
import { KeyManagementPage } from './pages/KeyManagementPage';

type Tab = 'keys' | 'chat' | 'history';

function App() {
  const [tab, setTab] = useState<Tab>('keys');
  const [error, setError] = useState('');

  return (
    <div className="container">
      <header>
        <h1>LLM 网关管理台</h1>
        <p>管理 API Key、测试对话、查看会话记录（本地版）</p>
      </header>

      <nav className="tabs">
        <button className={tab === 'keys' ? 'active' : ''} onClick={() => setTab('keys')}>
          Key 管理
        </button>
        <button className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>
          对话测试
        </button>
        <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
          会话记录
        </button>
      </nav>

      {error ? (
        <div className="error-box">
          <div>{error}</div>
          <div className="inline-actions">
            <button type="button" onClick={() => setError('')}>
              关闭
            </button>
          </div>
        </div>
      ) : null}

      {tab === 'keys' ? <KeyManagementPage onError={setError} /> : null}
      {tab === 'chat' ? <ChatTestPage onError={setError} /> : null}
      {tab === 'history' ? <ConversationHistoryPage onError={setError} /> : null}
    </div>
  );
}

export default App;
