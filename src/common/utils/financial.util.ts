import { Prisma } from '@prisma/client';
import { randomBytes, randomInt } from 'crypto';

export interface LockedAccountRow {
  id: string;
  user_id: string;
  account_number: string;
  balance: Prisma.Decimal | string;
  daily_cap: Prisma.Decimal | string;
  status: string;
  req_pin_to_withdraw: boolean;
}

export interface LockedPocketRow {
  id: string;
  account_id: string;
  name: string;
  target_amount: Prisma.Decimal | string;
  balance: Prisma.Decimal | string;
  locked_until: Date | string | null;
  status: string;
}

export function toDecimal(
  value: number | string | Prisma.Decimal,
): Prisma.Decimal {
  if (value instanceof Prisma.Decimal) {
    return value;
  }
  return new Prisma.Decimal(value.toString());
}

export function toMoneyNumber(
  value: number | string | Prisma.Decimal,
): number {
  return Number(toDecimal(value).toFixed(2));
}

export function getTodayDateOnly(now = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

export function parseDateOnly(dateStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function formatDateOnly(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toISOString().slice(0, 10);
}

export function generateReferenceBase(prefix = 'TXN'): string {
  const now = new Date();
  const yyyymmdd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const randomDigits = randomInt(1000000, 9999999);
  return `${prefix}-${yyyymmdd}-${randomDigits}`;
}

const ALPHANUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateCashReferenceCode(): string {
  const bytes = randomBytes(9);
  let suffix = '';
  for (let i = 0; i < 9; i++) {
    suffix += ALPHANUM[bytes[i] % ALPHANUM.length];
  }
  return `PKT${suffix}`;
}
