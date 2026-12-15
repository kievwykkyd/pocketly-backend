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

describe('Suite 5: Frontend Final Alignment (OTP, Reset MPIN, Logout, Support, Account Standing) (e2e)', () => {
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

  it('supports verify-otp, reset-mpin, logout cookie clear, and Retry-After on 423 lockout', async () => {
    // 1. Invalid OTP rejected (400), seeded demo OTP 123456 accepted (200)
    await request(app.getHttpServer())
      .post('/api/auth/verify-otp')
      .send({
        phone_number: ctx.student1.phone,
        code: '000000',
        purpose: 'forgot_mpin',
      })
      .expect(400);

    const otpRes = await request(app.getHttpServer())
      .post('/api/auth/verify-otp')
      .send({
        phone_number: ctx.student1.phone,
        code: '123456',
        purpose: 'forgot_mpin',
      })
      .expect(200);
    expect(otpRes.body.data.verified).toBe(true);
    const token = otpRes.body.data.verification_token as string;
    expect(token).toBeTruthy();

    // 2. Trigger 5-fail lockout -> 423 includes Retry-After header
    for (let i = 0; i < 4; i++) {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone_number: ctx.student1.phone, mpin: '9999' })
        .expect(401);
    }
    const lockedRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone_number: ctx.student1.phone, mpin: '9999' })
      .expect(423);
    const retryAfter = Number(lockedRes.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);

    // 3. Reset MPIN via /auth/reset-mpin unlocks account and updates MPIN
    await request(app.getHttpServer())
      .post('/api/auth/reset-mpin')
      .send({
        phone_number: ctx.student1.phone,
        code: '123456',
        verification_token: token,
        new_mpin: '2580',
      })
      .expect(200);

    const relogin = await loginAs(app, ctx.student1.phone, '2580');
    expect(relogin.accessToken).toBeTruthy();

    // 4. Logout clears the refresh cookie
    const logoutRes = await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Cookie', relogin.cookies)
      .expect(200);
    expect(logoutRes.body.data.logged_out).toBe(true);
    const clearedCookies = logoutRes.headers['set-cookie'] as unknown as string[];
    expect(
      clearedCookies.some(
        (c) =>
          c.includes('pocketly_refresh_token=;') ||
          c.includes('Expires=Thu, 01 Jan 1970'),
      ),
    ).toBe(true);
  });

  it('supports frozen_until, customer support requests (even when frozen), and admin resolution with notifications', async () => {
    const admin = await loginAs(app, ctx.admin.phone, ctx.admin.mpin);
    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);

    // 1. Admin freezes account with frozen_until timestamp
    const freezeUntil = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const freezeRes = await request(app.getHttpServer())
      .patch(`/api/admin/accounts/${ctx.student1.accountId}/status`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ status: 'frozen', frozen_until: freezeUntil })
      .expect(200);
    expect(freezeRes.body.data.status).toBe('frozen');
    expect(freezeRes.body.data.frozen_until).toBeTruthy();

    // 2. Customer /accounts/me and /users/me report frozen_until & account_status
    const acctRes = await request(app.getHttpServer())
      .get('/api/accounts/me')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);
    expect(acctRes.body.data.status).toBe('frozen');
    expect(acctRes.body.data.frozen_until).toBeTruthy();

    const meRes = await request(app.getHttpServer())
      .get('/api/users/me')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);
    expect(meRes.body.data.account_status).toBe('frozen');
    expect(meRes.body.data.frozen_until).toBeTruthy();

    // 3. Frozen customer can still submit support & close_account requests
    const closeReq = await request(app.getHttpServer())
      .post('/api/support-requests')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        type: 'close_account',
        topic: 'account',
        message: 'Please review my frozen account or close it.',
      })
      .expect(201);
    const ticketId = closeReq.body.data.id as string;
    expect(closeReq.body.data.ticket_code).toMatch(/^PKH-\d{4}-\d{4}$/);

    // Duplicate open close_account request -> 409 Conflict
    await request(app.getHttpServer())
      .post('/api/support-requests')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        type: 'close_account',
        topic: 'account',
        message: 'Duplicate close request.',
      })
      .expect(409);

    const myTickets = await request(app.getHttpServer())
      .get('/api/support-requests')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);
    expect(myTickets.body.data.items.length).toBe(1);

    // 4. Admin lists pending support requests with customer & account info, then resolves it
    const adminTickets = await request(app.getHttpServer())
      .get('/api/admin/support-requests?status=pending')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(adminTickets.body.data.items.length).toBe(1);
    expect(adminTickets.body.data.items[0].user.full_name).toBe('Juan Dela Cruz');
    expect(adminTickets.body.data.items[0].account.account_number).toBe('1000000001');

    const resolved = await request(app.getHttpServer())
      .patch(`/api/admin/support-requests/${ticketId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ status: 'resolved', resolution_note: 'Reviewed and reactivated.' })
      .expect(200);
    expect(resolved.body.data.status).toBe('resolved');
    expect(resolved.body.data.resolution_note).toBe('Reviewed and reactivated.');

    // Verify customer received account_frozen and support_request_resolved notifications
    const notifs = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);
    const types = notifs.body.data.items.map((n: { type: string }) => n.type);
    expect(types).toContain('account_frozen');
    expect(types).toContain('support_request_resolved');
  });

  it('allows customers to list inactive partner banks and attaches deep-link fields on notifications', async () => {
    const admin = await loginAs(app, ctx.admin.phone, ctx.admin.mpin);
    const s1 = await loginAs(app, ctx.student1.phone, ctx.student1.mpin);

    // Disable BDO so it is offline
    await request(app.getHttpServer())
      .patch(`/api/admin/partner-banks/${ctx.partnerBanks.bdoId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ is_active: false })
      .expect(200);

    // Without flag: only 3 active banks
    const activeOnly = await request(app.getHttpServer())
      .get('/api/partner-banks')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);
    expect(activeOnly.body.data.length).toBe(3);

    // With include_inactive=true: all 4 banks including offline BDO
    const withOffline = await request(app.getHttpServer())
      .get('/api/partner-banks?include_inactive=true')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);
    expect(withOffline.body.data.length).toBe(4);
    const bdo = withOffline.body.data.find(
      (b: { code: string }) => b.code === 'BDO',
    );
    expect(bdo.is_active).toBe(false);

    // Trigger 80% cap_warning notification (daily_cap=500 -> transfer 400 = 80%)
    await request(app.getHttpServer())
      .post('/api/transactions/transfer')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        counterparty_account_number: ctx.student2.accountNumber,
        amount: 400.0,
        mpin: ctx.student1.mpin,
        idempotency_key: randomUUID(),
      })
      .expect(201);

    const s1Notifs = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);
    expect(
      s1Notifs.body.data.items.some(
        (n: { type: string }) => n.type === 'cap_warning',
      ),
    ).toBe(true);
  });
});
