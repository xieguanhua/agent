import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api/client';
import type { AdminKey, KeyStatus } from '../api/client';

interface Props {
  onError: (msg: string) => void;
}

const PROVIDER_OPTIONS = ['gemini', 'openai', 'anthropic'] as const;
const CUSTOM_OPTION = '__custom__';

export function KeyManagementPage({ onError }: Props) {
  const [keys, setKeys] = useState<AdminKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState('');
  const [hint, setHint] = useState('');
  const [form, setForm] = useState({
    provider: 'gemini',
    api_key: '',
    weight: 1,
    rpm_limit: 3500,
    tpm_limit: 180000,
    daily_limit: 1000000,
  });
  const [providerSelect, setProviderSelect] = useState<string>(form.provider);

  const load = async () => {
    try {
      setLoading(true);
      const list = await api.listKeys();
      setKeys(list);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'LIST_KEYS_FAILED'}: ${err.message || '加载 Key 列表失败'}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.api_key.trim() || !form.provider.trim() || form.weight < 1) {
      setHint('请完整填写 Provider、API Key，且权重需大于 0');
      return;
    }
    try {
      setSubmitting(true);
      await api.createKey(form);
      setForm({ ...form, api_key: '' });
      setHint('新增 Key 成功');
      await load();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'CREATE_KEY_FAILED'}: ${err.message || '新增失败'}`);
    } finally {
      setSubmitting(false);
    }
  };

  const onProviderSelectChange = (value: string) => {
    setProviderSelect(value);
    if (value !== CUSTOM_OPTION) {
      setForm((prev) => ({ ...prev, provider: value }));
    }
  };

  const changeStatus = async (id: string, status: KeyStatus) => {
    try {
      setActionLoadingId(id);
      await api.updateKeyStatus(id, status);
      setHint('状态更新成功');
      await load();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'UPDATE_STATUS_FAILED'}: ${err.message || '状态更新失败'}`);
    } finally {
      setActionLoadingId('');
    }
  };

  const deleteKey = async (id: string) => {
    const confirmed = window.confirm('确认删除该 Key？删除后不可恢复。');
    if (!confirmed) return;
    try {
      setActionLoadingId(id);
      await api.deleteKey(id);
      setHint('删除成功');
      await load();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'DELETE_KEY_FAILED'}: ${err.message || '删除失败'}`);
    } finally {
      setActionLoadingId('');
    }
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>API Key 管理</h2>
      </div>
      {hint ? <div className="hint-banner">{hint}</div> : null}
      <form className="grid" onSubmit={onSubmit}>
        <label>
          Provider
          <select
            value={providerSelect}
            onChange={(e) => onProviderSelectChange(e.target.value)}
          >
            {PROVIDER_OPTIONS.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
            <option value={CUSTOM_OPTION}>自定义输入...</option>
          </select>
          {providerSelect === CUSTOM_OPTION ? (
            <input
              value={form.provider}
              onChange={(e) => setForm({ ...form, provider: e.target.value })}
              placeholder="输入自定义 provider"
            />
          ) : null}
        </label>
        <label>
          API Key
          <input
            value={form.api_key}
            onChange={(e) => setForm({ ...form, api_key: e.target.value })}
            placeholder="输入上游 key"
            autoComplete="off"
          />
        </label>
        <label>
          权重
          <input
            type="number"
            value={form.weight}
            onChange={(e) => setForm({ ...form, weight: Number(e.target.value) })}
          />
        </label>
        <button className="submit-button" type="submit" disabled={submitting}>
          {submitting ? '添加中...' : '添加 Key'}
        </button>
      </form>

      <div className="table-wrap">
        {loading ? (
          <p className="empty-state">加载中...</p>
        ) : keys.length === 0 ? (
          <p className="empty-state">暂无 Key，先在上方添加第一条。</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Provider</th>
                <th>Mask</th>
                <th>Status</th>
                <th>Weight</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((item) => (
                <tr key={item.id}>
                  <td>{item.provider}</td>
                  <td>{item.apiKeyMask}</td>
                  <td>
                    <span className={`status-badge status-${item.status}`}>{item.status}</span>
                  </td>
                  <td>{item.weight}</td>
                  <td className="actions">
                    <button
                      disabled={actionLoadingId === item.id}
                      onClick={() =>
                        changeStatus(item.id, item.status === 'active' ? 'disabled' : 'active')
                      }
                    >
                      {actionLoadingId === item.id
                        ? '处理中...'
                        : item.status === 'active'
                          ? '禁用'
                          : '启用'}
                    </button>
                    <button
                      disabled={actionLoadingId === item.id}
                      onClick={() => changeStatus(item.id, 'cooldown')}
                    >
                      冷却
                    </button>
                    <button
                      className="danger-button"
                      disabled={actionLoadingId === item.id}
                      onClick={() => deleteKey(item.id)}
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
