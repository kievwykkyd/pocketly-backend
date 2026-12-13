import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

function getPepper(): string {
  const pepper = process.env.MPIN_PEPPER;
  if (!pepper || pepper.length < 16) {
    throw new Error(
      'MPIN_PEPPER environment variable must be set and at least 16 characters long.',
    );
  }
  return pepper;
}

async function hashMpin(rawMpin: string, pepper: string): Promise<string> {
  return argon2.hash(rawMpin + pepper, {
    type: argon2.argon2id,
  });
}

async function main() {
  const pepper = getPepper();

  const adminMpinHash = await hashMpin('1234', pepper);
  const cashierMpinHash = await hashMpin('1234', pepper);
  const studentMpinHash = await hashMpin('1234', pepper);

  // 1. Seed System Admin
  const admin = await prisma.user.upsert({
    where: { phone_number: '+639170000001' },
    update: {
      email: 'admin@pocketly.ph',
      mpin_hash: adminMpinHash,
      full_name: 'Pocketly System Admin',
      role: 'admin',
      status: 'active',
      failed_login_count: 0,
      locked_until: null,
    },
    create: {
      phone_number: '+639170000001',
      email: 'admin@pocketly.ph',
      mpin_hash: adminMpinHash,
      full_name: 'Pocketly System Admin',
      role: 'admin',
      status: 'active',
    },
  });

  // 2. Seed Campus Cashier
  const cashier = await prisma.user.upsert({
    where: { phone_number: '+639170000002' },
    update: {
      email: 'cashier@pocketly.ph',
      mpin_hash: cashierMpinHash,
      full_name: 'Campus Teller Cashier',
      role: 'cashier',
      status: 'active',
      failed_login_count: 0,
      locked_until: null,
    },
    create: {
      phone_number: '+639170000002',
      email: 'cashier@pocketly.ph',
      mpin_hash: cashierMpinHash,
      full_name: 'Campus Teller Cashier',
      role: 'cashier',
      status: 'active',
    },
  });

  // 3. Seed Demo Student 1 + Primary Account + Sample Goal Pocket
  const student1 = await prisma.user.upsert({
    where: { phone_number: '+639171111111' },
    update: {
      email: 'juan.delacruz@student.pocketly.ph',
      full_name: 'Juan Dela Cruz',
      role: 'customer',
      status: 'active',
    },
    create: {
      phone_number: '+639171111111',
      email: 'juan.delacruz@student.pocketly.ph',
      mpin_hash: studentMpinHash,
      full_name: 'Juan Dela Cruz',
      role: 'customer',
      status: 'active',
    },
  });

  const account1 = await prisma.account.upsert({
    where: { user_id: student1.id },
    update: {},
    create: {
      user_id: student1.id,
      account_number: '1000000001',
      balance: '5000.00',
      daily_cap: '500.00',
      status: 'active',
      req_pin_to_withdraw: true,
    },
  });

  await prisma.pocket.upsert({
    where: {
      account_id_name: {
        account_id: account1.id,
        name: 'Tuition Fund',
      },
    },
    update: {},
    create: {
      account_id: account1.id,
      name: 'Tuition Fund',
      target_amount: '15000.00',
      balance: '1000.00',
      status: 'active',
    },
  });

  // 4. Seed Demo Student 2 + Primary Account
  const student2 = await prisma.user.upsert({
    where: { phone_number: '+639172222222' },
    update: {
      email: 'maria.santos@student.pocketly.ph',
      full_name: 'Maria Santos',
      role: 'customer',
      status: 'active',
    },
    create: {
      phone_number: '+639172222222',
      email: 'maria.santos@student.pocketly.ph',
      mpin_hash: studentMpinHash,
      full_name: 'Maria Santos',
      role: 'customer',
      status: 'active',
    },
  });

  const account2 = await prisma.account.upsert({
    where: { user_id: student2.id },
    update: {},
    create: {
      user_id: student2.id,
      account_number: '1000000002',
      balance: '2500.00',
      daily_cap: '1000.00',
      status: 'active',
      req_pin_to_withdraw: true,
    },
  });

  // 5. Seed 4 Philippine Commercial Partner Banks
  const partnerBanks = [
    { name: 'BDO Unibank', code: 'BDO', fee: '15.00', is_active: true },
    {
      name: 'Bank of the Philippine Islands',
      code: 'BPI',
      fee: '15.00',
      is_active: true,
    },
    { name: 'Metrobank', code: 'MBTC', fee: '15.00', is_active: true },
    {
      name: 'UnionBank of the Philippines',
      code: 'UBP',
      fee: '10.00',
      is_active: true,
    },
  ];

  for (const bank of partnerBanks) {
    await prisma.partnerBank.upsert({
      where: { code: bank.code },
      update: {
        name: bank.name,
        fee: bank.fee,
        is_active: bank.is_active,
      },
      create: bank,
    });
  }

  console.log('Pocketly database seeded successfully:', {
    adminId: admin.id,
    cashierId: cashier.id,
    students: [
      { userId: student1.id, accountNumber: account1.account_number },
      { userId: student2.id, accountNumber: account2.account_number },
    ],
    partnerBanks: partnerBanks.map((b) => b.code),
  });
}

main()
  .catch((error) => {
    console.error('Error seeding Pocketly database:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
