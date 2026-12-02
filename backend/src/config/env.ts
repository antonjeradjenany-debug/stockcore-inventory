import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const isTest = process.env.NODE_ENV === 'test';

const dbName = isTest
  ? process.env.TEST_DB_NAME || 'task_inventory_test_db'
  : process.env.DB_NAME || 'task_inventory_db';

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isTest,
  port: Number(process.env.PORT || 5000),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  db: {
    host: isTest
      ? process.env.TEST_DB_HOST || process.env.DB_HOST || 'localhost'
      : process.env.DB_HOST || 'localhost',
    port: Number(
      isTest
        ? process.env.TEST_DB_PORT || process.env.DB_PORT || 5432
        : process.env.DB_PORT || 5432
    ),
    database: dbName,
    user: isTest
      ? process.env.TEST_DB_USER || process.env.DB_USER || 'postgres'
      : process.env.DB_USER || 'postgres',
    password: isTest
      ? process.env.TEST_DB_PASSWORD ?? process.env.DB_PASSWORD ?? ''
      : process.env.DB_PASSWORD ?? '',
    connectionString: isTest
      ? process.env.TEST_DATABASE_URL
      : process.env.DATABASE_URL,
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'dev_access_secret_change_me',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev_refresh_secret_change_me',
    accessExpiresIn: process.env.ACCESS_TOKEN_EXPIRES_IN || '15m',
    refreshExpiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d',
  },
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
};