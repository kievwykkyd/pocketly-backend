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

describe('Suite 2: Auth, RBAC, 423 Lockout, IDOR & Validation (e2e)', () => {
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

  it('rotates JWT access token via HTTP-only refresh cookie and rejects missing/tampered tokens', async () => {
    const login = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);
    expect(login.user.mpin_hash).toBeUndefined();
    expect(login.user.failed_login_count).toBeUndefined();
    expect(login.user.locked_until).toBeUndefined();

    // Missing cookie -> 401
    await request(app.getHttpServer()).post('/api/auth/refresh').expect(401);

    // Valid cookie -> 200
    const refreshRes = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', login.cookies)
      .expect(200);
    expect(refreshRes.body.data.access_token).toBeDefined();

    // Missing or tampered Bearer JWT -> 401
    await request(app.getHttpServer()).get('/api/accounts/me').expect(401);
    await request(app.getHttpServer())
      .get('/api/accounts/me')
      .set('Authorization', 'Bearer invalid.jwt.token')
      .expect(401);
  });

  it('locks account with HTTP 423 on 5th failed MPIN attempt and records AUTH_LOCKOUT', async () => {
    for (let i = 1; i <= 4; i++) {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone_number: ctx.student1.phone, mpin: '9999' })
        .expect(401);
    }

    const lockoutRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone_number: ctx.student1.phone, mpin: '9999' })
      .expect(423);
    expect(lockoutRes.body.statusCode).toBe(423);
    expect(lockoutRes.body.error).toBe('ACCOUNT_LOCKED');

    // Valid MPIN must still return 423 during lockout window
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone_number: ctx.student1.phone, mpin: ctx.student1.mpin })
      .expect(423);

    const audit = await prisma.auditLog.findFirst({
      where: { user_id: ctx.student1.userId, action: 'AUTH_LOCKOUT' },
    });
    expect(audit).not.toBeNull();
  });

  it('enforces RBAC role boundaries across customer, cashier, and admin', async () => {
    const studentAuth = await loginAs(
      app,
      ctx.student1.phone,
      ctx.student1.mpin,
    );
    const cashierAuth = await loginAs(app, ctx.cashier.phone, ctx.cashier.mpin);

    // Customer forbidden from cashier & admin endpoints
    await request(app.getHttpServer())
      .post('/api/cashier/cash-requests/process')
      .set('Authorization', `Bearer ${studentAuth.accessToken}`)
      .send({ reference_code: 'PKT123456789', action: 'approve' })
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/admin/audit-logs')
      .set('Authorization', `Bearer ${studentAuth.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/admin/partner-banks')
      .set('Authorization', `Bearer ${studentAuth.accessToken}`)
      .send({ name: 'Test Bank', code: 'TST', fee: 10 })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/admin/accounts/${ctx.student2.accountId}/status`)
      .set('Authorization', `Bearer ${studentAuth.accessToken}`)
      .send({ status: 'frozen' })
      .expect(403);

    // Cashier forbidden from customer-only & admin-only endpoints
    await request(app.getHttpServer())
      .get('/api/accounts/me')
      .set('Authorization', `Bearer ${cashierAuth.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/admin/audit-logs')
      .set('Authorization', `Bearer ${cashierAuth.accessToken}`)
      .expect(403);
  });

  it('prevents horizontal IDOR across Goal Pockets, Cash Requests, Notifications, and History', async () => {
    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);
    const s2 = await loginAs(app, ctx.student2.phone, ctx.student2.mpin);

    // Create a cash slip & notification owned by Student 1
    const s1Slip = await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ type: 'cash_in', amount: 250.0 })
      .expect(201);

    const s1Notif = await prisma.notification.create({
      data: {
        user_id: ctx.student1.userId,
        type: 'transfer_received',
        message: 'Private student 1 notification',
      },
    });

    // Student 2 attempts to mutate Student 1's resources -> 404 Not Found
    await request(app.getHttpServer())
      .patch(`/api/pockets/${ctx.student1.pocketId}`)
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .send({ name: 'Hijacked Pocket' })
      .expect(404);

    await request(app.getHttpServer())
      .post(`/api/pockets/${ctx.student1.pocketId}/withdraw`)
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .send({ amount: 100.0 })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/pockets/${ctx.student1.pocketId}`)
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/cash-requests/${s1Slip.body.data.id}`)
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .patch(`/api/notifications/${s1Notif.id}/read`)
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .expect(404);

    // Student 2 passing Student 1's account_id to /transactions/history must never see Student 1's rows
    await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: 50.0,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(201);

    const s2History = await request(app.getHttpServer())
      .get(`/api/transactions/history?account_id=${ctx.student1.accountId}`)
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .expect(200);
    for (const item of s2History.body.data.items) {
      expect(item.account_id).toBe(ctx.student2.accountId);
    }
  });

  it('rejects undocumented properties (forbidNonWhitelisted) and enforces MPIN on sensitive mutations', async () => {
    // Unknown field on register -> RFC 7807 400
    const badReg = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        phone_number: '+639179990099',
        full_name: 'Hacker Student',
        mpin: '1234',
        role: 'admin',
      })
      .expect(400);
    expect(badReg.body.type).toContain('https://pocketly.ph/errors/');

    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);

    // Supplying an invalid MPIN when updating security settings -> 401
    await request(app.getHttpServer())
      .patch('/api/accounts/me/security-settings')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ req_pin_to_withdraw: false, mpin: '9999' })
      .expect(401);

    // Outgoing P2P, external transfer, and cash-out without MPIN when req_pin_to_withdraw=true -> 401
    await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: 25.0,
        idempotency_key: randomUUID(),
      })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/external-transfers')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        partner_bank_id: ctx.partnerBanks.bdoId,
        recipient_account_no: '1234567890',
        recipient_name: 'Jane Doe',
        amount: 25.0,
        idempotency_key: randomUUID(),
      })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ type: 'cash_out', amount: 25.0 })
      .expect(401);
  });
});
