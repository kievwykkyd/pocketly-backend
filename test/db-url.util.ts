import * as dotenv from 'dotenv';

dotenv.config();

const TEST_DB_NAME = 'pocketly_test';

export function getTestDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (raw) {
    const parsed = new URL(raw);
    const dbName = parsed.pathname.replace(/^\//, '');
    if (!dbName.toLowerCase().includes('test') || dbName === 'pocketly') {
      throw new Error(
        `Refusing to run E2E tests against non-test database '${dbName}'.`,
      );
    }
    return parsed.toString();
  }

  const base = process.env.DATABASE_URL?.trim();
  if (!base) {
    throw new Error(
      'DATABASE_URL (or TEST_DATABASE_URL) must be set in .env to run E2E tests.',
    );
  }

  const parsed = new URL(base);
  parsed.pathname = `/${TEST_DB_NAME}`;
  return parsed.toString();
}

export function getMaintenanceDatabaseUrl(): string {
  const testUrl = new URL(getTestDatabaseUrl());
  testUrl.pathname = '/postgres';
  return testUrl.toString();
}
