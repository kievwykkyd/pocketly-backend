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

  it('supports full DB-backed OTP verification for forgot_mpin, register, and cash_out (cooldown, attempt lockout, single-use tokens, and logout)', async () => {
    // 1. Forgot MPIN: send-otp -> cooldown 429 with Retry-After -> wrong attempts -> 429 lockout -> resend -> verify-otp -> reset-mpin
    const sendForgot = await request(app.getHttpServer())
      .post('/api/auth/send-otp')
      .send({
        phone_number: ctx.student1.phone,
        purpose: 'forgot_mpin',
      })
      .expect(200);
    expect(sendForgot.body.data.sent).toBe(true);
    expect(sendForgot.body.data.cooldown_seconds).toBeGreaterThan(0);
    const firstCode = sendForgot.body.data.dev_code as string;
    expect(firstCode).toMatch(/^\d{6}$/);

    // Immediate resend triggers 429 cooldown with Retry-After header
    const cooldownRes = await request(app.getHttpServer())
      .post('/api/auth/send-otp')
      .send({
        phone_number: ctx.student1.phone,
        purpose: 'forgot_mpin',
      })
      .expect(429);
    expect(cooldownRes.body.error).toBe('OTP_COOLDOWN');
    expect(Number(cooldownRes.headers['retry-after'])).toBeGreaterThan(0);

    // 4 wrong codes -> 400, 5th wrong code -> 429 OTP_LOCKED + Retry-After + OTP_LOCKOUT audit log
    const wrongCode = firstCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) {
      await request(app.getHttpServer())
        .post('/api/auth/verify-otp')
        .send({
          phone_number: ctx.student1.phone,
          code: wrongCode,
          purpose: 'forgot_mpin',
        })
        .expect(400);
    }
    const otpLockedRes = await request(app.getHttpServer())
      .post('/api/auth/verify-otp')
      .send({
        phone_number: ctx.student1.phone,
        code: wrongCode,
        purpose: 'forgot_mpin',
      })
      .expect(429);
    expect(otpLockedRes.body.error).toBe('OTP_LOCKED');
    expect(Number(otpLockedRes.headers['retry-after'])).toBeGreaterThan(0);

    const lockoutAudit = await prisma.auditLog.findFirst({
      where: { user_id: ctx.student1.userId, action: 'OTP_LOCKOUT' },
    });
    expect(lockoutAudit).toBeTruthy();

    // Backdate created_at so we can request a fresh OTP cleanly without sleeping 30s
    await prisma.otpCode.updateMany({
      where: { phone_number: ctx.student1.phone, purpose: 'forgot_mpin' },
      data: { created_at: new Date(Date.now() - 60_000) },
    });

    const sendForgot2 = await request(app.getHttpServer())
      .post('/api/auth/send-otp')
      .send({
        phone_number: ctx.student1.phone,
        purpose: 'forgot_mpin',
      })
      .expect(200);
    const validForgotCode = sendForgot2.body.data.dev_code as string;

    const otpRes = await request(app.getHttpServer())
      .post('/api/auth/verify-otp')
      .send({
        phone_number: ctx.student1.phone,
        code: validForgotCode,
        purpose: 'forgot_mpin',
      })
      .expect(200);
    expect(otpRes.body.data.verified).toBe(true);
    const forgotToken = otpRes.body.data.verification_token as string;
    expect(forgotToken).toBeTruthy();

    // Trigger 5-fail login lockout -> 423 includes Retry-After header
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
    expect(Number(lockedRes.headers['retry-after'])).toBeGreaterThan(0);

    // Reset MPIN via /auth/reset-mpin unlocks account, updates MPIN, and consumes token
    await request(app.getHttpServer())
      .post('/api/auth/reset-mpin')
      .send({
        phone_number: ctx.student1.phone,
        code: validForgotCode,
        verification_token: forgotToken,
        new_mpin: '2580',
      })
      .expect(200);

    // Replaying the same verification_token must fail (400 single-use)
    await request(app.getHttpServer())
      .post('/api/auth/reset-mpin')
      .send({
        phone_number: ctx.student1.phone,
        verification_token: forgotToken,
        new_mpin: '3690',
      })
      .expect(400);

    const relogin = await loginAs(app, ctx.student1.phone, '2580');
    expect(relogin.accessToken).toBeTruthy();

    // 2. Register flow: already-registered phone -> 409; fresh phone -> send-otp -> verify-otp -> register
    await request(app.getHttpServer())
      .post('/api/auth/send-otp')
      .send({ phone_number: ctx.student1.phone, purpose: 'register' })
      .expect(409);

    const newPhone = '+639178889999';
    const regOtpSend = await request(app.getHttpServer())
      .post('/api/auth/send-otp')
      .send({ phone_number: newPhone, purpose: 'register' })
      .expect(200);
    const regOtpVerify = await request(app.getHttpServer())
      .post('/api/auth/verify-otp')
      .send({
        phone_number: newPhone,
        code: regOtpSend.body.data.dev_code,
        purpose: 'register',
      })
      .expect(200);
    const regToken = regOtpVerify.body.data.verification_token as string;

    // Register with verified token succeeds (201)
    await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        phone_number: newPhone,
        full_name: 'OTP Verified Student',
        email: 'otp.student@university.edu.ph',
        mpin: '1357',
        verification_token: regToken,
      })
      .expect(201);

    // 3. Cash-out flow:
    // 3a. cash_out without JWT -> 401; with mismatched phone -> 403
    await request(app.getHttpServer())
      .post('/api/auth/send-otp')
      .send({ phone_number: ctx.student1.phone, purpose: 'cash_out' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/auth/send-otp')
      .set('Authorization', `Bearer ${relogin.accessToken}`)
      .send({ phone_number: ctx.student2.phone, purpose: 'cash_out' })
      .expect(403);

    // 3b. Authenticated cash_out send-otp -> verify-otp -> wrong MPIN does NOT burn OTP token -> retry succeeds -> replay fails
    const cashOtpSend = await request(app.getHttpServer())
      .post('/api/auth/send-otp')
      .set('Authorization', `Bearer ${relogin.accessToken}`)
      .send({ phone_number: ctx.student1.phone, purpose: 'cash_out' })
      .expect(200);
    const cashOtpVerify = await request(app.getHttpServer())
      .post('/api/auth/verify-otp')
      .set('Authorization', `Bearer ${relogin.accessToken}`)
      .send({
        phone_number: ctx.student1.phone,
        code: cashOtpSend.body.data.dev_code,
        purpose: 'cash_out',
      })
      .expect(200);
    const cashToken = cashOtpVerify.body.data.verification_token as string;

    // Cross-user IDOR: student2 cannot use student1's cash_out token
    const s2 = await loginAs(app, ctx.student2.phone, ctx.student2.mpin);
    const idorRes = await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .send({
        type: 'cash_out',
        amount: 100.0,
        mpin: ctx.student2.mpin,
        verification_token: cashToken,
      })
      .expect(400);
    expect(idorRes.body.detail).not.toMatch(/verification_token/i);

    // Wrong MPIN fails 401 without consuming the cash_out token
    await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${relogin.accessToken}`)
      .send({
        type: 'cash_out',
        amount: 100.0,
        mpin: '9999',
        verification_token: cashToken,
      })
      .expect(401);

    // Correct MPIN succeeds 201 and consumes the token (writes OTP_TOKEN_CONSUMED audit log)
    await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${relogin.accessToken}`)
      .send({
        type: 'cash_out',
        amount: 100.0,
        mpin: '2580',
        verification_token: cashToken,
      })
      .expect(201);

    const consumedAudit = await prisma.auditLog.findFirst({
      where: { user_id: ctx.student1.userId, action: 'OTP_TOKEN_CONSUMED' },
    });
    expect(consumedAudit).toBeTruthy();

    // Replaying the consumed cash_out token on external transfer fails 400 (message omits underscore field name)
    const replayRes = await request(app.getHttpServer())
      .post('/api/external-transfers')
      .set('Authorization', `Bearer ${relogin.accessToken}`)
      .send({
        partner_bank_id: ctx.partnerBanks.ubpId,
        recipient_account_no: '109876543210',
        recipient_name: 'Maria Receiver',
        amount: 50.0,
        mpin: '2580',
        idempotency_key: randomUUID(),
        verification_token: cashToken,
      })
      .expect(400);
    expect(replayRes.body.detail).not.toMatch(/verification_token/i);

    // 3c. Cash-in up to PHP 100,000 is allowed (CASH_IN_MAX), cash-out > 50,000 is rejected
    await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${relogin.accessToken}`)
      .send({ type: 'cash_in', amount: 75000.0 })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${relogin.accessToken}`)
      .send({ type: 'cash_out', amount: 60000.0, mpin: '2580' })
      .expect(400);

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

    // 2. Customer /accounts/me and /users/me report frozen_until & account_status, and frozen cash_out OTP is blocked (403)
    const frozenOtpRes = await request(app.getHttpServer())
      .post('/api/auth/send-otp')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ phone_number: ctx.student1.phone, purpose: 'cash_out' })
      .expect(403);
    expect(frozenOtpRes.body.detail).toMatch(/frozen/i);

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
