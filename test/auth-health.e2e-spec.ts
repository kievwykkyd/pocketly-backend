import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/modules/prisma/prisma.service';

describe('Phase 2 Smoke: Health, Auth, Serialization & Lockout (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const testPhone = '+639179990001';
  const testEmail = 'phase2.smoke@student.pocketly.ph';
  const validMpin = '2468';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    await cleanupTestUser();
  });

  afterAll(async () => {
    await cleanupTestUser();
    if (app) {
      await app.close();
    }
  });

  async function cleanupTestUser() {
    if (!prisma) return;
    const existing = await prisma.user.findUnique({
      where: { phone_number: testPhone },
      include: { account: true },
    });
    if (!existing) return;
    await prisma.auditLog.deleteMany({ where: { user_id: existing.id } });
    await prisma.notification.deleteMany({ where: { user_id: existing.id } });
    if (existing.account) {
      await prisma.account.delete({ where: { id: existing.account.id } });
    }
    await prisma.user.delete({ where: { id: existing.id } });
  }

  it('GET /api/health returns 200 and connected PostgreSQL status', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);

    expect(res.body.statusCode).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.database).toBe('connected');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('POST /api/auth/register rejects unknown fields with RFC 7807 400 error', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        phone_number: testPhone,
        full_name: 'Smoke Test Student',
        mpin: validMpin,
        role: 'admin', // forbidden extra field
      })
      .expect(400);

    expect(res.body.status).toBe(400);
    expect(res.body.statusCode).toBe(400);
    expect(res.body.type).toContain('https://pocketly.ph/errors/');
    expect(res.body.instance).toBe('/api/auth/register');
  });

  it('POST /api/auth/register creates student + 10-digit account, sets cookie, excludes sensitive fields', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        phone_number: testPhone,
        email: testEmail,
        full_name: 'Smoke Test Student',
        mpin: validMpin,
      })
      .expect(201);

    expect(res.body.statusCode).toBe(201);
    expect(res.body.data.access_token).toBeDefined();
    expect(res.body.data.account.account_number).toMatch(/^\d{10}$/);
    expect(res.body.data.account.balance).toBe(0);
    expect(res.body.data.account.daily_cap).toBe(500);
    expect(res.body.data.user.role).toBe('customer');
    // Verify @Exclude() fields are stripped by ClassSerializerInterceptor
    expect(res.body.data.user.mpin_hash).toBeUndefined();
    expect(res.body.data.user.failed_login_count).toBeUndefined();
    expect(res.body.data.user.locked_until).toBeUndefined();

    const setCookie = res.headers['set-cookie'] as unknown as string[];
    expect(setCookie).toBeDefined();
    expect(
      setCookie.some(
        (c) => c.includes('pocketly_refresh_token=') && c.includes('HttpOnly'),
      ),
    ).toBe(true);
  });

  it('POST /api/auth/login succeeds and POST /api/auth/refresh rotates token via cookie', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone_number: testPhone, mpin: validMpin })
      .expect(200);

    expect(loginRes.body.data.access_token).toBeDefined();
    expect(loginRes.body.data.user.mpin_hash).toBeUndefined();

    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    const refreshRes = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', cookies)
      .expect(200);

    expect(refreshRes.body.data.access_token).toBeDefined();
  });

  it('POST /api/auth/login locks account on 5th failed attempt (HTTP 423) and writes AUTH_LOCKOUT audit log', async () => {
    for (let i = 1; i <= 4; i++) {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone_number: testPhone, mpin: '9999' })
        .expect(401);
    }

    const lockoutRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone_number: testPhone, mpin: '9999' })
      .expect(423);

    expect(lockoutRes.body.statusCode).toBe(423);
    expect(lockoutRes.body.error).toBe('ACCOUNT_LOCKED');

    // Even valid MPIN is rejected while locked
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone_number: testPhone, mpin: validMpin })
      .expect(423);

    const user = await prisma.user.findUnique({
      where: { phone_number: testPhone },
    });
    const audit = await prisma.auditLog.findFirst({
      where: { user_id: user!.id, action: 'AUTH_LOCKOUT' },
    });
    expect(audit).not.toBeNull();
  });
});
