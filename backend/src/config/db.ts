import { Pool, QueryResult, QueryResultRow } from 'pg';
import { env } from './env';

export const pool = new Pool({
  host: env.db.host,
  port: env.db.port,
  database: env.db.database,
  user: env.db.user,
  password: env.db.password,
});

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params);
}

export async function testDatabaseConnection(): Promise<void> {
  await pool.query('SELECT 1');
}
export async function resetTestDatabase(): Promise<void> {
  if (!env.isTest || !env.db.database.toLowerCase().includes('test')) {
    throw new Error(
      `Refusing destructive database reset on "${env.db.database}" (NODE_ENV="${env.nodeEnv}")`
    );
  }

  await pool.query(`
    TRUNCATE TABLE
      inventory_transactions,
      notifications,
      audit_logs,
      password_reset_tokens,
      user_sessions,
      products,
      categories,
      users
    RESTART IDENTITY CASCADE;
  `);

  await pool.query(`
    INSERT INTO roles (name, description) VALUES
      ('SUPER_ADMIN', 'Full system, user, role, report, and audit access'),
      ('ADMIN', 'Inventory manager with product, stock adjustment, and report access'),
      ('STAFF', 'Standard employee with read, search, alert, and authorized task access')
    ON CONFLICT (name) DO NOTHING;
  `);
}