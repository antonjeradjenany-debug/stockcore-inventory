import { Client } from 'pg';
import request from 'supertest';
import bcrypt from 'bcrypt';
import app from '../../app';
import { env } from '../../config/env';
import { pool, query, resetTestDatabase } from '../../config/db';

export interface SeededUser {
  id: string;
  email: string;
  password: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';
  token: string;
  cookieHeader: string;
}

export interface SeededTestContext {
  superAdmin: SeededUser;
  admin: SeededUser;
  staff: SeededUser;
  categoryId: number;
}

// Arbitrary constant lock ID dedicated to StockCore test DB reset + seed serialization
const TEST_DB_SEED_LOCK_ID = 847291045;

let seedQueue: Promise<unknown> = Promise.resolve();
let poolClosed = false;
let closingPoolPromise: Promise<void> | null = null;

async function acquireSeedLock(): Promise<Client> {
  const lockClient = new Client({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user: env.db.user,
    password: env.db.password,
  });
  await lockClient.connect();
  await lockClient.query('SELECT pg_advisory_lock($1)', [TEST_DB_SEED_LOCK_ID]);
  return lockClient;
}

async function releaseSeedLock(lockClient: Client | null): Promise<void> {
  if (!lockClient) return;
  try {
    await lockClient.query('SELECT pg_advisory_unlock($1)', [TEST_DB_SEED_LOCK_ID]);
  } finally {
    await lockClient.end().catch(() => undefined);
  }
}

async function runCleanAndSeed(): Promise<SeededTestContext> {
  let lockClient: Client | null = null;

  try {
    lockClient = await acquireSeedLock();
    await resetTestDatabase();

    const password = 'TestPassword@123';
    const passwordHash = await bcrypt.hash(password, 10);

    const rolesRes = await query<{ id: number; name: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF' }>(
      'SELECT id, name FROM roles'
    );
    const roleMap = new Map(rolesRes.rows.map((r) => [r.name, r.id]));

    const usersToInsert = [
      {
        fullName: 'Test Super Admin',
        email: 'superadmin.test@stockcore.local',
        role: 'SUPER_ADMIN' as const,
      },
      {
        fullName: 'Test Admin',
        email: 'admin.test@stockcore.local',
        role: 'ADMIN' as const,
      },
      {
        fullName: 'Test Staff',
        email: 'staff.test@stockcore.local',
        role: 'STAFF' as const,
      },
    ];

    const createdUsers: Record<
      string,
      { id: string; email: string; role: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF' }
    > = {};

    for (const u of usersToInsert) {
      const res = await query<{ id: string }>(
        `INSERT INTO users (full_name, email, password_hash, auth_provider, role_id, is_active)
         VALUES ($1, $2, $3, 'LOCAL', $4, TRUE)
         ON CONFLICT (email) DO UPDATE
           SET full_name = EXCLUDED.full_name,
               password_hash = EXCLUDED.password_hash,
               role_id = EXCLUDED.role_id,
               is_active = TRUE
         RETURNING id`,
        [u.fullName, u.email, passwordHash, roleMap.get(u.role)]
      );
      createdUsers[u.role] = {
        id: res.rows[0].id,
        email: u.email,
        role: u.role,
      };
    }

    const catRes = await query<{ id: number }>(
      `INSERT INTO categories (name, description)
       VALUES ('Electronics', 'Test hardware category')
       ON CONFLICT (name) DO UPDATE
         SET description = EXCLUDED.description
       RETURNING id`
    );

    const loginAs = async (u: {
      id: string;
      email: string;
      role: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';
    }): Promise<SeededUser> => {
      const res = await request(app).post('/api/auth/login').send({
        email: u.email,
        password,
      });

      if (res.status !== 200) {
        throw new Error(
          `Login failed for ${u.email} (${u.role}): HTTP ${res.status} - ${JSON.stringify(res.body)}`
        );
      }

      const token =
        res.body?.accessToken ||
        res.body?.token ||
        res.body?.data?.accessToken ||
        res.body?.data?.token ||
        '';

      if (!token) {
        throw new Error(
          `Login for ${u.email} (${u.role}) returned no token: ${JSON.stringify(res.body)}`
        );
      }

      const rawCookies = res.headers['set-cookie'];
      const cookieHeader = Array.isArray(rawCookies)
        ? rawCookies.map((c) => c.split(';')[0]).join('; ')
        : '';

      return {
        ...u,
        password,
        token,
        cookieHeader,
      };
    };

    return {
      superAdmin: await loginAs(createdUsers.SUPER_ADMIN),
      admin: await loginAs(createdUsers.ADMIN),
      staff: await loginAs(createdUsers.STAFF),
      categoryId: catRes.rows[0].id,
    };
  } finally {
    await releaseSeedLock(lockClient);
  }
}

export async function cleanAndSeedTestDb(): Promise<SeededTestContext> {
  const nextTask = seedQueue.then(() => runCleanAndSeed());
  seedQueue = nextTask.catch(() => undefined);
  return nextTask;
}

export function authHeaders(user: SeededUser): Record<string, string> {
  const headers: Record<string, string> = {};
  if (user.token) {
    headers.Authorization = `Bearer ${user.token}`;
  }
  if (user.cookieHeader) {
    headers.Cookie = user.cookieHeader;
  }
  return headers;
}

export async function closeTestPool(): Promise<void> {
  if (poolClosed) {
    return;
  }

  if (!closingPoolPromise) {
    closingPoolPromise = pool
      .end()
      .then(() => {
        poolClosed = true;
      })
      .catch((err) => {
        if (
          err instanceof Error &&
          err.message.includes('Called end on pool more than once')
        ) {
          poolClosed = true;
          return;
        }
        throw err;
      })
      .finally(() => {
        closingPoolPromise = null;
      });
  }

  await closingPoolPromise;
}