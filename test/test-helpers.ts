import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/modules/prisma/prisma.service';

export interface SeededTestContext {
  admin: { id: string; phone: string; mpin: string };
  cashier: { id: string; phone: string; mpin: string };
  student1: {
    userId: string;
    accountId: string;
    accountNumber: string;
    phone: string;
    mpin: string;
    pocketId: string;
  };
  student2: {
    userId: string;
    accountId: string;
    accountNumber: string;
    phone: string;
    mpin: string;
  };
  partnerBanks: {
    bdoId: string;
    bpiId: string;
    mbtcId: string;
    ubpId: string;
  };
}

export async function createTestApp(): Promise<{
  app: INestApplication;
  prisma: PrismaService;
}> {
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();
  configureApp(app);
  await app.init();

  const prisma = app.get(PrismaService);
  return { app, prisma };
}

export async function resetAndSeedTestDb(
  prisma: PrismaService,
): Promise<SeededTestContext> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      otp_codes,
      support_requests,
      audit_logs,
      notifications,
      external_transfers,
      cash_requests,
      spending_logs,
      transactions,
      pockets,
      accounts,
      partner_banks,
      users
    RESTART IDENTITY CASCADE
  `);

  const pepper = process.env.MPIN_PEPPER!;
  const [adminHash, cashierHash, studentHash] = await Promise.all([
    argon2.hash('1234' + pepper, { type: argon2.argon2id }),
    argon2.hash('1234' + pepper, { type: argon2.argon2id }),
    argon2.hash('1234' + pepper, { type: argon2.argon2id }),
  ]);

  const admin = await prisma.user.create({
    data: {
      phone_number: '+639170000001',
      email: 'admin@pocketly.ph',
      mpin_hash: adminHash,
      full_name: 'Pocketly System Admin',
      role: 'admin',
      status: 'active',
    },
  });

  const cashier = await prisma.user.create({
    data: {
      phone_number: '+639170000002',
      email: 'cashier@pocketly.ph',
      mpin_hash: cashierHash,
      full_name: 'Campus Teller Cashier',
      role: 'cashier',
      status: 'active',
    },
  });

  const student1 = await prisma.user.create({
    data: {
      phone_number: '+639171111111',
      email: 'juan.delacruz@student.pocketly.ph',
      mpin_hash: studentHash,
      full_name: 'Juan Dela Cruz',
      role: 'customer',
      status: 'active',
    },
  });

  const account1 = await prisma.account.create({
    data: {
      user_id: student1.id,
      account_number: '1000000001',
      balance: '5000.00',
      daily_cap: '500.00',
      status: 'active',
      req_pin_to_withdraw: true,
    },
  });

  const pocket1 = await prisma.pocket.create({
    data: {
      account_id: account1.id,
      name: 'Tuition Fund',
      target_amount: '15000.00',
      balance: '1000.00',
      status: 'active',
    },
  });

  const student2 = await prisma.user.create({
    data: {
      phone_number: '+639172222222',
      email: 'maria.santos@student.pocketly.ph',
      mpin_hash: studentHash,
      full_name: 'Maria Santos',
      role: 'customer',
      status: 'active',
    },
  });

  const account2 = await prisma.account.create({
    data: {
      user_id: student2.id,
      account_number: '1000000002',
      balance: '2500.00',
      daily_cap: '1000.00',
      status: 'active',
      req_pin_to_withdraw: true,
    },
  });

  const [bdo, bpi, mbtc, ubp] = await Promise.all([
    prisma.partnerBank.create({
      data: { name: 'BDO Unibank', code: 'BDO', fee: '15.00', is_active: true },
    }),
    prisma.partnerBank.create({
      data: {
        name: 'Bank of the Philippine Islands',
        code: 'BPI',
        fee: '15.00',
        is_active: true,
      },
    }),
    prisma.partnerBank.create({
      data: { name: 'Metrobank', code: 'MBTC', fee: '15.00', is_active: true },
    }),
    prisma.partnerBank.create({
      data: {
        name: 'UnionBank of the Philippines',
        code: 'UBP',
        fee: '10.00',
        is_active: true,
      },
    }),
  ]);

  return {
    admin: { id: admin.id, phone: admin.phone_number, mpin: '1234' },
    cashier: { id: cashier.id, phone: cashier.phone_number, mpin: '1234' },
    student1: {
      userId: student1.id,
      accountId: account1.id,
      accountNumber: account1.account_number,
      phone: student1.phone_number,
      mpin: '1234',
      pocketId: pocket1.id,
    },
    student2: {
      userId: student2.id,
      accountId: account2.id,
      accountNumber: account2.account_number,
      phone: student2.phone_number,
      mpin: '1234',
    },
    partnerBanks: {
      bdoId: bdo.id,
      bpiId: bpi.id,
      mbtcId: mbtc.id,
      ubpId: ubp.id,
    },
  };
}

export async function loginAs(
  app: INestApplication,
  phone_number: string,
  mpin: string,
): Promise<{
  accessToken: string;
  cookies: string[];
  user: Record<string, unknown>;
}> {
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ phone_number, mpin })
    .expect(200);

  return {
    accessToken: res.body.data.access_token as string,
    cookies: (res.headers['set-cookie'] as unknown as string[]) ?? [],
    user: res.body.data.user as Record<string, unknown>,
  };
}
