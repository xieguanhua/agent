import { PrismaClient } from '@prisma/client/edge';

const prisma = new PrismaClient();

async function main() {
  // 先清理测试数据，保证重复执行 seed 不会污染状态。
  await prisma.keyHealthEvent.deleteMany();
  await prisma.usageLog.deleteMany();
  await prisma.message.deleteMany();
  await prisma.conversation.deleteMany();
  await prisma.llmKey.deleteMany();

  console.log('Seeding gateway data...');

  // 仅写入演示数据，密文在真实环境由应用层加密后写入。
  const key1 = await prisma.llmKey.create({
    data: {
      provider: 'openai',
      apiKeyCipher: 'seed.cipher.value.1',
      apiKeyMask: 'sk-12***abcd',
      status: 'active',
      weight: 3,
      rpmLimit: 3500,
      tpmLimit: 180000,
      dailyLimit: 1000000,
    },
  });

  const conversation = await prisma.conversation.create({
    data: {
      id: 'conv-seed-001',
      tenantId: 'tenant-demo',
      userId: 'user-demo',
      stickyKeyId: key1.id,
      summaryText: '用户在询问如何搭建 LLM API 网关，重点关注可靠性与合规性。',
      messages: {
        create: [
          {
            role: 'system',
            content: '你是一个可靠的网关助手。',
            model: 'gpt-4o-mini',
            provider: 'openai',
          },
          {
            role: 'user',
            content: '帮我设计 key 轮换策略',
            model: 'gpt-4o-mini',
            provider: 'openai',
          },
        ],
      },
    },
  });

  console.log({ key1, conversationId: conversation.id });
}

main()
  .catch((e) => console.error(e))
  .finally(async () => {
    await prisma.$disconnect();
  });
