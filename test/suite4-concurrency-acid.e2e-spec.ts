import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  createTestApp,
  loginAs,
  resetAndSeedTestDb,
  SeededTestContext,
} from './test-helpers';

describe('Suite 4: Concurrency, Idempotency & ACID Stress Suite (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: SeededTestContext;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    ctx = await resetAndSeedTestDb(prisma);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('handles 10 concurrent distinct P2P transfers without overdraft, cap breach, or deadlock', async () => {
    // Configure exact boundary: balance = 500.00, daily_cap = 500.00
    await prisma.account.update({
      where: { id: ctx.student1.accountId },
      data: { balance: '500.00', daily_cap: '500.00' },
    });

    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);

    const requests = Array.from({ length: 10 }, () =>
      request(app.getHttpServer())
        .post('/api/transactions/transfer')
        .set('Authorization', `Bearer ${s1.accessToken}`)
        .send({
          counterparty_account_number: ctx.student2.accountNumber,
          amount: 100.0,
          mpin: ctx.student1.mpin,
          idempotency_key: randomUUID(),
          note: 'Concurrent distinct transfer',
        }),
    );

    const responses = await Promise.all(requests);

    const successes = responses.filter((r) => r.status === 201);
    const rejections = responses.filter((r) => r.status === 400);
    const serverErrors = responses.filter((r) => r.status >= 500);

    expect(serverErrors.length).toBe(0);
    expect(successes.length).toBe(5);
    expect(rejections.length).toBe(5);

    const [acct1, acct2, spendLog, debitCount, creditCount] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: ctx.student1.accountId } }),
      prisma.account.findUniqueOrThrow({ where: { id: ctx.student2.accountId } }),
      prisma.spendingLog.findFirstOrThrow({
        where: { account_id: ctx.student1.accountId },
      }),
      prisma.transaction.count({
        where: { account_id: ctx.student1.accountId, type: 'transfer_out' },
      }),
      prisma.transaction.count({
        where: { account_id: ctx.student2.accountId, type: 'transfer_in' },
      }),
    ]);

    expect(acct1.balance.toFixed(2)).toBe('0.00');
    expect(acct2.balance.toFixed(2)).toBe('3000.00'); // 2500.00 + 500.00
    expect(spendLog.total_spent.toFixed(2)).toBe('500.00');
    expect(debitCount).toBe(5);
    expect(creditCount).toBe(5);
  });

  it('executes 10 concurrent identical-idempotency_key transfers exactly once', async () => {
    await prisma.account.update({
      where: { id: ctx.student1.accountId },
      data: { balance: '1000.00', daily_cap: '1000.00' },
    });

    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);
    const sharedKey = randomUUID();

    const requests = Array.from({ length: 10 }, () =>
      request(app.getHttpServer())
        .post('/api/transactions/transfer')
        .set('Authorization', `Bearer ${s1.accessToken}`)
        .send({
          counterparty_account_number: ctx.student2.accountNumber,
          amount: 150.0,
          mpin: ctx.student1.mpin,
          idempotency_key: sharedKey,
          note: 'Concurrent duplicate retry',
        }),
    );

    const responses = await Promise.all(requests);

    expect(responses.every((r) => r.status === 201)).toBe(true);
    const refNos = new Set(responses.map((r) => r.body.data.reference_no));
    expect(refNos.size).toBe(1);

    const [acct1, acct2, spendLog, keyRows] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: ctx.student1.accountId } }),
      prisma.account.findUniqueOrThrow({ where: { id: ctx.student2.accountId } }),
      prisma.spendingLog.findFirstOrThrow({
        where: { account_id: ctx.student1.accountId },
      }),
      prisma.transaction.count({
        where: { idempotency_key: sharedKey },
      }),
    ]);

    expect(acct1.balance.toFixed(2)).toBe('850.00'); // 1000 - 150
    expect(acct2.balance.toFixed(2)).toBe('2650.00'); // 2500 + 150
    expect(spendLog.total_spent.toFixed(2)).toBe('150.00');
    expect(keyRows).toBe(1);
  });

  it('executes bidirectional simultaneous A->B and B->A transfers deadlock-free with conserved totals', async () => {
    await Promise.all([
      prisma.account.update({
        where: { id: ctx.student1.accountId },
        data: { balance: '1000.00', daily_cap: '1000.00' },
      }),
      prisma.account.update({
        where: { id: ctx.student2.accountId },
        data: { balance: '1000.00', daily_cap: '1000.00' },
      }),
    ]);

    const [s1, s2] = await Promise.all([
      loginAs(app, ctx.student1.phone, ctx.student1.mpin),
      loginAs(app, ctx.student2.phone, ctx.student2.mpin),
    ]);

    const aToB = Array.from({ length: 5 }, () =>
      request(app.getHttpServer())
        .post('/api/transactions/transfer')
        .set('Authorization', `Bearer ${s1.accessToken}`)
        .send({
          counterparty_account_number: ctx.student2.accountNumber,
          amount: 50.0,
          mpin: ctx.student1.mpin,
          idempotency_key: randomUUID(),
        }),
    );

    const bToA = Array.from({ length: 5 }, () =>
      request(app.getHttpServer())
        .post('/api/transactions/transfer')
        .set('Authorization', `Bearer ${s2.accessToken}`)
        .send({
          counterparty_account_number: ctx.student1.accountNumber,
          amount: 30.0,
          mpin: ctx.student2.mpin,
          idempotency_key: randomUUID(),
        }),
    );

    const responses = await Promise.all([...aToB, ...bToA]);
    expect(responses.every((r) => r.status === 201)).toBe(true);

    const [acct1, acct2] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: ctx.student1.accountId } }),
      prisma.account.findUniqueOrThrow({ where: { id: ctx.student2.accountId } }),
    ]);

    // Student 1: 1000 - (5 * 50) + (5 * 30) = 900.00
    // Student 2: 1000 + (5 * 50) - (5 * 30) = 1100.00
    expect(acct1.balance.toFixed(2)).toBe('900.00');
    expect(acct2.balance.toFixed(2)).toBe('1100.00');
    expect(acct1.balance.plus(acct2.balance).toFixed(2)).toBe('2000.00');
  });
});
