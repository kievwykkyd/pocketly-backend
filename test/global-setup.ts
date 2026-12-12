import { PrismaClient } from '@prisma/client';
import { execSync } from 'child_process';
import { getMaintenanceDatabaseUrl, getTestDatabaseUrl } from './db-url.util';

export default async function globalSetup(): Promise<void> {
  const testDbUrl = getTestDatabaseUrl();
  const parsed = new URL(testDbUrl);
  const dbName = parsed.pathname.replace(/^\//, '');

  if (!dbName.toLowerCase().includes('test') || dbName === 'pocketly') {
    throw new Error(
      `Safety abort: refusing globalSetup against database '${dbName}'.`,
    );
  }

  const adminPrisma = new PrismaClient({
    datasources: { db: { url: getMaintenanceDatabaseUrl() } },
  });

  try {
    const existing = await adminPrisma.$queryRaw<Array<{ exists: number }>>`
      SELECT 1 AS exists FROM pg_database WHERE datname = ${dbName}
    `;
    if (existing.length === 0) {
      await adminPrisma.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await adminPrisma.$disconnect();
  }

  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: testDbUrl,
    },
  });
}
