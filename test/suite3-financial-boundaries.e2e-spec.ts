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

describe('Suite 3: Financial Boundaries & Daily Cap Suite (e2e)', () => {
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

  it('rejects non-positive amounts, >2 decimal places, self-transfers, and overdrafts', async () => {
    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);

    // amount = 0
    await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: 0,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(400);

    // amount < 0
    await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: -100,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(400);

    // >2 decimal places
    await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: 10.123,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(400);

    // Self-transfer
    const selfRes = await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student1.accountNumber,
        amount: 50.0,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(400);
    expect(selfRes.body.error).toBe('SELF_TRANSFER_NOT_ALLOWED');

    // Insufficient balance (raise cap temporarily to isolate balance check)
    await prisma.account.update({
      where: { id: ctx.student1.accountId },
      data: { daily_cap: '20000.00' },
    });
    const overRes = await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: 9999.0,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(400);
    expect(overRes.body.error).toBe('INSUFFICIENT_BALANCE');
  });

  it('enforces daily_cap across P2P transfers and external transfer fees (HTTP 400 DAILY_CAP_EXCEEDED)', async () => {
    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);

    // Student 1 daily_cap is 500.00. First P2P 450.00 -> succeeds, 50.00 remaining
    const firstP2P = await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: 450.0,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(201);
    expect(firstP2P.body.data.spent_today).toBe(450);
    expect(firstP2P.body.data.remaining_daily_cap).toBe(50);

    // P2P 50.01 -> exceeds 500.00 daily cap -> HTTP 400 DAILY_CAP_EXCEEDED
    const exceedP2P = await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: 50.01,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(400);
    expect(exceedP2P.body.error).toBe('DAILY_CAP_EXCEEDED');

    // External transfer 40.00 + 15.00 BDO fee (55.00 > 50.00 remaining) -> DAILY_CAP_EXCEEDED
    const exceedExt = await request(app.getHttpServer())
      .post('/api/external-transfers')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        partner_bank_id: ctx.partnerBanks.bdoId,
        recipient_account_no: '001122334455',
        recipient_name: 'External User',
        amount: 40.0,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(400);
    expect(exceedExt.body.error).toBe('DAILY_CAP_EXCEEDED');

    // Exact remaining cap: 35.00 + 15.00 BDO fee = 50.00 -> succeeds and triggers cap_reached notification
    const exactExt = await request(app.getHttpServer())
      .post('/api/external-transfers')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        partner_bank_id: ctx.partnerBanks.bdoId,
        recipient_account_no: '001122334455',
        recipient_name: 'External User',
        amount: 35.0,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(201);
    expect(exactExt.body.data.spent_today).toBe(500);
    expect(exactExt.body.data.remaining_daily_cap).toBe(0);

    const capNotif = await prisma.notification.findFirst({
      where: { user_id: ctx.student1.userId, type: 'cap_reached' },
    });
    expect(capNotif).not.toBeNull();
  });

  it('enforces Goal Pocket time-lock and non-zero deletion boundaries', async () => {
    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);

    // Create a pocket locked until tomorrow (UTC)
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);

    const createRes = await request(app.getHttpServer())
      .post('/api/pockets')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        name: 'Locked Graduation Savings',
        target_amount: 1000.0,
        locked_until: tomorrow,
      })
      .expect(201);
    const lockedPocketId = createRes.body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/pockets/${lockedPocketId}/deposit`)
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ amount: 200.0, idempotency_key: randomUUID() })
      .expect(201);

    // Withdraw before locked_until -> 400 POCKET_LOCKED
    const withdrawLocked = await request(app.getHttpServer())
      .post(`/api/pockets/${lockedPocketId}/withdraw`)
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ amount: 50.0 })
      .expect(400);
    expect(withdrawLocked.body.error).toBe('POCKET_LOCKED');

    // Shorten locked_until -> 400 LOCK_DATE_CANNOT_BE_SHORTENED
    const shortenRes = await request(app.getHttpServer())
      .patch(`/api/pockets/${lockedPocketId}`)
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ locked_until: today })
      .expect(400);
    expect(shortenRes.body.error).toBe('LOCK_DATE_CANNOT_BE_SHORTENED');

    // Delete pocket with balance > 0 -> 400 POCKET_NON_ZERO_BALANCE
    const deleteNonZero = await request(app.getHttpServer())
      .delete(`/api/pockets/${lockedPocketId}`)
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(400);
    expect(deleteNonZero.body.error).toBe('POCKET_NON_ZERO_BALANCE');
  });

  it('rejects expired/cancelled cash slips and frozen-account transfers', async () => {
    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);
    const cashier = await loginAs(app, ctx.cashier.phone, ctx.cashier.mpin);
    const admin = await loginAs(app, ctx.admin.phone, ctx.admin.mpin);

    // Generate slip and backdate expires_at to simulate expiry
    const slipRes = await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ type: 'cash_in', amount: 300.0 })
      .expect(201);

    await prisma.cashRequest.update({
      where: { id: slipRes.body.data.id },
      data: { expires_at: new Date(Date.now() - 60 * 1000) },
    });

    const expiredProcess = await request(app.getHttpServer())
      .post('/api/cashier/cash-requests/process')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ reference_code: slipRes.body.data.reference_code, action: 'approve' })
      .expect(400);
    expect(expiredProcess.body.error).toBe('SLIP_EXPIRED');

    const refreshedSlip = await prisma.cashRequest.findUnique({
      where: { id: slipRes.body.data.id },
    });
    expect(refreshedSlip?.status).toBe('expired');

    // Cancelled slip cannot be processed
    const slip2 = await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ type: 'cash_in', amount: 200.0 })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/api/cash-requests/${slip2.body.data.id}`)
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);

    const cancelledProcess = await request(app.getHttpServer())
      .post('/api/cashier/cash-requests/process')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ reference_code: slip2.body.data.reference_code, action: 'approve' })
      .expect(400);
    expect(cancelledProcess.body.error).toBe('SLIP_NOT_PENDING');

    // Freeze account -> blocks transfers
    await request(app.getHttpServer())
      .patch(`/api/admin/accounts/${ctx.student1.accountId}/status`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ status: 'frozen' })
      .expect(200);

    const frozenTxn = await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: 50.0,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(403);
    expect(frozenTxn.body.error).toBe('ACCOUNT_NOT_ACTIVE');
  });
});
