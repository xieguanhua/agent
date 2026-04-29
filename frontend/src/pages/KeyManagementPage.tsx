import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  message,
} from 'antd';
import { api } from '../api/client';
import type { AdminKey, KeyStatus } from '../api/client';

interface Props {
  onError: (msg: string) => void;
}

const PROVIDER_OPTIONS = ['gemini', 'openai', 'anthropic'] as const;
type KeyFormValues = {
  name: string;
  provider: string;
  customProvider?: string;
  api_key: string;
  weight: number;
  rpm_limit?: number;
  tpm_limit?: number;
  daily_limit?: number;
};

export function KeyManagementPage({ onError }: Props) {
  const [messageApi, contextHolder] = message.useMessage();
  const [keys, setKeys] = useState<AdminKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState('');
  const [form] = Form.useForm<KeyFormValues>();
  const [editForm] = Form.useForm<KeyFormValues>();
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editSubmitting, setEditSubmitting] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      const list = await api.listKeys();
      setKeys(list);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(
        `${err.code || 'LIST_KEYS_FAILED'}: ${
          err.message || '加载 Key 列表失败'
        }`,
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const onSubmit = async (values: KeyFormValues) => {
    try {
      setSubmitting(true);
      const provider =
        values.provider === '__custom__'
          ? values.customProvider?.trim() || ''
          : values.provider;
      await api.createKey({
        name: values.name.trim(),
        provider,
        api_key: values.api_key,
        weight: values.weight,
        rpm_limit: values.rpm_limit,
        tpm_limit: values.tpm_limit,
        daily_limit: values.daily_limit,
      });
      form.setFieldValue('api_key', '');
      messageApi.success('新增 Key 成功');
      await load();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(
        `${err.code || 'CREATE_KEY_FAILED'}: ${err.message || '新增失败'}`,
      );
    } finally {
      setSubmitting(false);
    }
  };

  const changeStatus = async (id: string, status: KeyStatus) => {
    try {
      setActionLoadingId(id);
      await api.updateKeyStatus(id, status);
      messageApi.success('状态更新成功');
      await load();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(
        `${err.code || 'UPDATE_STATUS_FAILED'}: ${
          err.message || '状态更新失败'
        }`,
      );
    } finally {
      setActionLoadingId('');
    }
  };

  const deleteKey = async (id: string) => {
    try {
      setActionLoadingId(id);
      await api.deleteKey(id);
      messageApi.success('删除成功');
      await load();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(
        `${err.code || 'DELETE_KEY_FAILED'}: ${err.message || '删除失败'}`,
      );
    } finally {
      setActionLoadingId('');
    }
  };

  const openEditModal = (item: AdminKey) => {
    setEditingKeyId(item.id);
    const isPresetProvider = PROVIDER_OPTIONS.includes(
      item.provider as (typeof PROVIDER_OPTIONS)[number],
    );
    editForm.setFieldsValue({
      name: item.name || '',
      provider: isPresetProvider ? item.provider : '__custom__',
      customProvider: isPresetProvider ? '' : item.provider,
      api_key: '',
      weight: item.weight,
      rpm_limit: item.rpmLimit || undefined,
      tpm_limit: item.tpmLimit || undefined,
      daily_limit: item.dailyLimit || undefined,
    });
  };

  const closeEditModal = () => {
    setEditingKeyId(null);
    editForm.resetFields();
  };

  const onSubmitEdit = async (values: KeyFormValues) => {
    if (!editingKeyId) return;
    try {
      setEditSubmitting(true);
      const provider =
        values.provider === '__custom__'
          ? values.customProvider?.trim() || ''
          : values.provider;
      await api.updateKey(editingKeyId, {
        name: values.name.trim(),
        provider,
        api_key: values.api_key?.trim() ? values.api_key : undefined,
        weight: values.weight,
        rpm_limit: values.rpm_limit,
        tpm_limit: values.tpm_limit,
        daily_limit: values.daily_limit,
      });
      messageApi.success('编辑 Key 成功');
      closeEditModal();
      await load();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      onError(
        `${err.code || 'UPDATE_KEY_FAILED'}: ${err.message || '编辑失败'}`,
      );
    } finally {
      setEditSubmitting(false);
    }
  };

  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      {contextHolder}
      <Card title="新增 API Key">
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            name: '',
            provider: 'gemini',
            api_key: '',
            weight: 1,
            rpm_limit: 3500,
            tpm_limit: 180000,
            daily_limit: 1000000,
          }}
          onFinish={onSubmit}
        >
          <div className="form-grid">
            <Form.Item
              label="Key 名称"
              name="name"
              rules={[{ required: true, message: '请输入 Key 名称' }]}
            >
              <Input maxLength={64} placeholder="例如：生产-gemini-01" />
            </Form.Item>
            <Form.Item
              label="Provider"
              name="provider"
              rules={[{ required: true }]}
            >
              <Select
                options={[
                  ...PROVIDER_OPTIONS.map((item) => ({
                    label: item,
                    value: item,
                  })),
                  { label: '自定义输入...', value: '__custom__' },
                ]}
                placeholder="请选择 provider"
              />
            </Form.Item>
            <Form.Item shouldUpdate noStyle>
              {() =>
                form.getFieldValue('provider') === '__custom__' ? (
                  <Form.Item
                    label="自定义 Provider"
                    name="customProvider"
                    rules={[
                      { required: true, message: '请输入自定义 provider' },
                    ]}
                  >
                    <Input placeholder="输入自定义 provider" />
                  </Form.Item>
                ) : null
              }
            </Form.Item>
            <Form.Item
              label="API Key"
              name="api_key"
              rules={[{ required: true, message: '请输入 API Key' }]}
            >
              <Input.Password autoComplete="off" placeholder="输入上游 key" />
            </Form.Item>
            <Form.Item
              label="权重"
              name="weight"
              rules={[{ required: true, message: '请输入权重' }]}
            >
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="RPM 上限" name="rpm_limit">
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="TPM 上限" name="tpm_limit">
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="日上限" name="daily_limit">
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
          </div>
          <Button type="primary" htmlType="submit" loading={submitting}>
            添加 Key
          </Button>
        </Form>
      </Card>

      <Card title="Key 列表">
        <Table
          rowKey="id"
          loading={loading}
          dataSource={keys}
          pagination={{ pageSize: 8 }}
          locale={{ emptyText: '暂无 Key，先新增一条。' }}
          columns={[
            {
              title: '名称',
              dataIndex: 'name',
              render: (value?: string | null) => value || '-',
            },
            { title: 'Provider', dataIndex: 'provider' },
            { title: 'Mask', dataIndex: 'apiKeyMask' },
            {
              title: '状态',
              dataIndex: 'status',
              render: (status: KeyStatus) => {
                if (status === 'active') return <Tag color="green">active</Tag>;
                if (status === 'cooldown')
                  return <Tag color="gold">cooldown</Tag>;
                return <Tag>disabled</Tag>;
              },
            },
            { title: '权重', dataIndex: 'weight' },
            {
              title: '操作',
              render: (_, item) => (
                <Space wrap>
                  <Button
                    size="small"
                    loading={actionLoadingId === item.id}
                    onClick={() =>
                      changeStatus(
                        item.id,
                        item.status === 'active' ? 'disabled' : 'active',
                      )
                    }
                  >
                    {item.status === 'active' ? '禁用' : '启用'}
                  </Button>
                  <Button size="small" onClick={() => openEditModal(item)}>
                    编辑
                  </Button>
                  <Button
                    size="small"
                    loading={actionLoadingId === item.id}
                    onClick={() => changeStatus(item.id, 'cooldown')}
                  >
                    冷却
                  </Button>
                  <Popconfirm
                    title="确认删除这条 Key？"
                    okText="删除"
                    cancelText="取消"
                    onConfirm={() => deleteKey(item.id)}
                  >
                    <Button
                      danger
                      size="small"
                      loading={actionLoadingId === item.id}
                    >
                      删除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>
      <Modal
        title="编辑 Key"
        open={Boolean(editingKeyId)}
        onCancel={closeEditModal}
        onOk={() => void editForm.submit()}
        confirmLoading={editSubmitting}
        destroyOnClose
      >
        <Form form={editForm} layout="vertical" onFinish={onSubmitEdit}>
          <Form.Item
            label="Key 名称"
            name="name"
            rules={[{ required: true, message: '请输入 Key 名称' }]}
          >
            <Input maxLength={64} placeholder="例如：生产-gemini-01" />
          </Form.Item>
          <Form.Item
            label="Provider"
            name="provider"
            rules={[{ required: true }]}
          >
            <Select
              options={[
                ...PROVIDER_OPTIONS.map((item) => ({
                  label: item,
                  value: item,
                })),
                { label: '自定义输入...', value: '__custom__' },
              ]}
              placeholder="请选择 provider"
            />
          </Form.Item>
          <Form.Item shouldUpdate noStyle>
            {() =>
              editForm.getFieldValue('provider') === '__custom__' ? (
                <Form.Item
                  label="自定义 Provider"
                  name="customProvider"
                  rules={[{ required: true, message: '请输入自定义 provider' }]}
                >
                  <Input placeholder="输入自定义 provider" />
                </Form.Item>
              ) : null
            }
          </Form.Item>
          <Form.Item label="新 API Key（可选）" name="api_key">
            <Input.Password autoComplete="off" placeholder="不填则保持原值" />
          </Form.Item>
          <Form.Item
            label="权重"
            name="weight"
            rules={[{ required: true, message: '请输入权重' }]}
          >
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item label="RPM 上限" name="rpm_limit">
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item label="TPM 上限" name="tpm_limit">
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item label="日上限" name="daily_limit">
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
