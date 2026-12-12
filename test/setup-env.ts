import { getTestDatabaseUrl } from './db-url.util';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = getTestDatabaseUrl();
