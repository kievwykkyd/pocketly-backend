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

describe('Suite 1: CRUD & Lifecycle Functional Suite (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: SeededTestContext;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    ctx = await resetAndSeedTestDb(prisma);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('executes full end-to-end CRUD and banking lifecycle across all 30 routes', async () => {
    // 1. Health check + Helmet headers
    const healthRes = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);
    expect(healthRes.body.data.status).toBe('ok');
    expect(healthRes.body.data.database).toBe('connected');
    expect(healthRes.headers['x-content-type-options']).toBe('nosniff');

    // 2. Register a brand-new student
    const newPhone = '+639178880001';
    const regRes = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        phone_number: newPhone,
        email: 'alex.rivera@student.pocketly.ph',
        full_name: 'Alex Rivera',
        mpin: '1357',
      })
      .expect(201);

    let studentToken = regRes.body.data.access_token as string;
    const studentAccountId = regRes.body.data.account.id as string;
    expect(regRes.body.data.account.account_number).toMatch(/^\d{10}$/);
    expect(regRes.body.data.account.balance).toBe(0);
    expect(regRes.body.data.account.daily_cap).toBe(500);

    // 3. Users /me & PATCH /users/me (profile update + MPIN rotation)
    const meRes = await request(app.getHttpServer())
      .get('/api/users/me')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(meRes.body.data.phone_number).toBe(newPhone);
    expect(meRes.body.data.mpin_hash).toBeUndefined();

    await request(app.getHttpServer())
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        full_name: 'Alex M. Rivera',
        current_mpin: '1357',
        new_mpin: '2468',
      })
      .expect(200);

    const relogin = await loginAs(app, newPhone, '2468');
    studentToken = relogin.accessToken;

    // 4. Accounts /me, daily-cap, security-settings
    const acctRes = await request(app.getHttpServer())
      .get('/api/accounts/me')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(acctRes.body.data.balance).toBe(0);

    const capRes = await request(app.getHttpServer())
      .patch('/api/accounts/me/daily-cap')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ daily_cap: 2000.0 })
      .expect(200);
    expect(capRes.body.data.daily_cap).toBe(2000);

    await request(app.getHttpServer())
      .patch('/api/accounts/me/security-settings')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ req_pin_to_withdraw: false, mpin: '2468' })
      .expect(200);

    await request(app.getHttpServer())
      .patch('/api/accounts/me/security-settings')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ req_pin_to_withdraw: true })
      .expect(200);

    // 5. Cash-in request -> list -> cashier approve; plus cancel flow
    const cashInSlip = await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ type: 'cash_in', amount: 1500.0 })
      .expect(201);
    const refCode = cashInSlip.body.data.reference_code as string;
    expect(refCode).toHaveLength(12);

    const slipList = await request(app.getHttpServer())
      .get('/api/cash-requests?status=pending')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(slipList.body.data.items.length).toBe(1);

    const cashierAuth = await loginAs(app, ctx.cashier.phone, ctx.cashier.mpin);
    const processRes = await request(app.getHttpServer())
      .post('/api/cashier/cash-requests/process')
      .set('Authorization', `Bearer ${cashierAuth.accessToken}`)
      .send({ reference_code: refCode, action: 'approve' })
      .expect(201);
    expect(processRes.body.data.cash_request.status).toBe('completed');
    expect(processRes.body.data.transaction.balance_after).toBe(1500);

    // Cancel a second pending slip
    const slipToCancel = await request(app.getHttpServer())
      .post('/api/cash-requests')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ type: 'cash_in', amount: 100.0 })
      .expect(201);
    const cancelRes = await request(app.getHttpServer())
      .delete(`/api/cash-requests/${slipToCancel.body.data.id}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(cancelRes.body.data.status).toBe('cancelled');

    // 6. Goal Pockets full CRUD + deposit (goal hit) + withdraw + delete
    const pocketCreate = await request(app.getHttpServer())
      .post('/api/pockets')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ name: 'Laptop Fund', target_amount: 500.0 })
      .expect(201);
    const pocketId = pocketCreate.body.data.id as string;

    await request(app.getHttpServer())
      .patch(`/api/pockets/${pocketId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ name: 'New Laptop Fund', target_amount: 400.0 })
      .expect(200);

    const depositRes = await request(app.getHttpServer())
      .post(`/api/pockets/${pocketId}/deposit`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ amount: 400.0, idempotency_key: randomUUID() })
      .expect(201);
    expect(depositRes.body.data.pocket_status).toBe('completed');
    expect(depositRes.body.data.balance_after).toBe(1100);

    const pocketsList = await request(app.getHttpServer())
      .get('/api/pockets')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(pocketsList.body.data[0].progress_percent).toBe(100);

    const withdrawRes = await request(app.getHttpServer())
      .post(`/api/pockets/${pocketId}/withdraw`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ amount: 400.0, idempotency_key: randomUUID() })
      .expect(201);
    expect(withdrawRes.body.data.pocket_balance_after).toBe(0);
    expect(withdrawRes.body.data.balance_after).toBe(1500);

    const deletePocket = await request(app.getHttpServer())
      .delete(`/api/pockets/${pocketId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(deletePocket.body.data.status).toBe('closed');

    // 7. Partner Banks CRUD (Admin) + Customer listing + External Transfer
    const adminAuth = await loginAs(app, ctx.admin.phone, ctx.admin.mpin);
    const bankCreate = await request(app.getHttpServer())
      .post('/api/admin/partner-banks')
      .set('Authorization', `Bearer ${adminAuth.accessToken}`)
      .send({ name: 'Land Bank of the Philippines', code: 'LBP', fee: 10.0 })
      .expect(201);
    const lbpId = bankCreate.body.data.id as string;

    const bankPatch = await request(app.getHttpServer())
      .patch(`/api/admin/partner-banks/${lbpId}`)
      .set('Authorization', `Bearer ${adminAuth.accessToken}`)
      .send({ fee: 5.0 })
      .expect(200);
    expect(bankPatch.body.data.fee).toBe(5);

    const banksList = await request(app.getHttpServer())
      .get('/api/partner-banks')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(banksList.body.data.length).toBe(5);

    const extRes = await request(app.getHttpServer())
      .post('/api/external-transfers')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        partner_bank_id: lbpId,
        recipient_account_no: '009876543210',
        recipient_name: 'Pedro Penduko',
        amount: 200.0,
        mpin: '2468',
        idempotency_key: randomUUID(),
        note: 'Dorm payment',
      })
      .expect(201);
    expect(extRes.body.data.fee).toBe(5);
    expect(extRes.body.data.total_debit).toBe(205);
    expect(extRes.body.data.balance_after).toBe(1295);

    // 8. Transaction History & Spending Logs
    const historyRes = await request(app.getHttpServer())
      .get('/api/transactions/history')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(historyRes.body.data.items.length).toBe(4);

    const spendRes = await request(app.getHttpServer())
      .get('/api/spending-logs')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(spendRes.body.data.summary.spent_today).toBe(205);
    expect(spendRes.body.data.summary.remaining_daily_cap).toBe(1795);

    // 9. Notifications (slip_processed + pocket_goal_hit) & mark read
    const notifList = await request(app.getHttpServer())
      .get('/api/notifications?is_read=false')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(notifList.body.data.unread_count).toBeGreaterThanOrEqual(2);
    const firstNotifId = notifList.body.data.items[0].id as string;

    const readRes = await request(app.getHttpServer())
      .patch(`/api/notifications/${firstNotifId}/read`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(readRes.body.data.is_read).toBe(true);

    // 10. Admin freeze -> unfreeze & Audit Logs check
    const freezeRes = await request(app.getHttpServer())
      .patch(`/api/admin/accounts/${studentAccountId}/status`)
      .set('Authorization', `Bearer ${adminAuth.accessToken}`)
      .send({ status: 'frozen' })
      .expect(200);
    expect(freezeRes.body.data.status).toBe('frozen');

    await request(app.getHttpServer())
      .patch(`/api/admin/accounts/${studentAccountId}/status`)
      .set('Authorization', `Bearer ${adminAuth.accessToken}`)
      .send({ status: 'active' })
      .expect(200);

    const auditRes = await request(app.getHttpServer())
      .get('/api/admin/audit-logs?action=ACCOUNT_FROZEN')
      .set('Authorization', `Bearer ${adminAuth.accessToken}`)
      .expect(200);
    expect(auditRes.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(auditRes.body.data.items[0].entity_id).toBe(studentAccountId);
  });
});
