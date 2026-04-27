import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api/client';
import type { AdminKey, KeyStatus } from '../api/client';

interface Props {
  onError: (msg: string) => void;
}

export function KeyManagementPage({ onError }: Props) {
  const [keys, setKeys] = useState<AdminKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({
    provider: 'gemini',
    api_key: '',
    weight: 1,
    rpm_limit: 3500,
    tpm_limit: 180000,
    daily_limit: 1000000,
  });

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
    if (!form.api_key.trim()) return;
    try {
      await api.createKey(form);
      setForm({ ...form, api_key: '' });
      await load();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'CREATE_KEY_FAILED'}: ${err.message || '新增失败'}`);
    }
  };

  const changeStatus = async (id: string, status: KeyStatus) => {
    try {
      await api.updateKeyStatus(id, status);
      await load();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(`${err.code || 'UPDATE_STATUS_FAILED'}: ${err.message || '状态更新失败'}`);
    }
  };

  const softDelete = async (id: string) => {
    await changeStatus(id, 'disabled');
  };

  return (
    <div className="panel">
      <h2>API Key 管理</h2>
      <form className="grid" onSubmit={onSubmit}>
        <label>
          Provider
          <input
            value={form.provider}
            onChange={(e) => setForm({ ...form, provider: e.target.value })}
            placeholder="gemini / openai / anthropic"
          />
        </label>
        <label>
          API Key
          <input
            value={form.api_key}
            onChange={(e) => setForm({ ...form, api_key: e.target.value })}
            placeholder="输入上游 key"
          />
        </label>
        <label>
          Weight
          <input
            type="number"
            value={form.weight}
            onChange={(e) => setForm({ ...form, weight: Number(e.target.value) })}
          />
        </label>
        <button type="submit">添加 Key</button>
      </form>

      <div className="table-wrap">
        {loading ? (
          <p>加载中...</p>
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
                  <td>{item.status}</td>
                  <td>{item.weight}</td>
                  <td className="actions">
                    <button onClick={() => changeStatus(item.id, 'active')}>启用</button>
                    <button onClick={() => changeStatus(item.id, 'cooldown')}>冷却</button>
                    <button onClick={() => softDelete(item.id)}>删除(禁用)</button>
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
