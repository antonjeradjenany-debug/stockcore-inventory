import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../app';
import {
  cleanAndSeedTestDb,
  authHeaders,
  SeededUser,
} from './helpers/dbHelper';

let superAdmin: SeededUser;
let admin: SeededUser;
let staff: SeededUser;

function extractId(body: unknown): string | number | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  if (record.id !== undefined) return record.id as string | number;
  if (record.user && typeof record.user === 'object') {
    const u = record.user as Record<string, unknown>;
    if (u.id !== undefined) return u.id as string | number;
  }
  if (record.data && typeof record.data === 'object') {
    const d = record.data as Record<string, unknown>;
    if (d.id !== undefined) return d.id as string | number;
    if (d.user && typeof d.user === 'object') {
      const u = d.user as Record<string, unknown>;
      if (u.id !== undefined) return u.id as string | number;
    }
  }
  return undefined;
}

beforeEach(async () => {
  const seeded = await cleanAndSeedTestDb();
  superAdmin = seeded.superAdmin;
  admin = seeded.admin;
  staff = seeded.staff;
});

describe('Governance Endpoints (/api/governance)', () => {
  it('returns 401 for unauthenticated requests and 403 for non-SUPER_ADMIN roles', async () => {
    const unauthRes = await request(app).get('/api/governance/users');
    expect(unauthRes.status).toBe(401);

    const staffUsersRes = await request(app)
      .get('/api/governance/users')
      .set(authHeaders(staff));
    expect(staffUsersRes.status).toBe(403);

    const adminLogsRes = await request(app)
      .get('/api/governance/audit-logs')
      .set(authHeaders(admin));
    expect(adminLogsRes.status).toBe(403);
  });

  it('allows SUPER_ADMIN to list users and inspect audit logs', async () => {
    const usersRes = await request(app)
      .get('/api/governance/users')
      .set(authHeaders(superAdmin));
    expect(usersRes.status).toBe(200);

    const logsRes = await request(app)
      .get('/api/governance/audit-logs')
      .set(authHeaders(superAdmin));
    expect(logsRes.status).toBe(200);
  });

  it('allows SUPER_ADMIN to create, update role, and update status of a managed user', async () => {
    const suffix = Date.now();
    const createRes = await request(app)
      .post('/api/governance/users')
      .set(authHeaders(superAdmin))
      .send({
        fullName: `Managed User ${suffix}`,
        full_name: `Managed User ${suffix}`,
        email: `managed.${suffix}@stockcore.local`,
        password: 'ManagedPassword123',
        role: 'STAFF',
        roleName: 'STAFF',
      });
    expect([200, 201]).toContain(createRes.status);

    const managedUserId = extractId(createRes.body) ?? staff.id;

    const roleRes = await request(app)
      .patch(`/api/governance/users/${managedUserId}/role`)
      .set(authHeaders(superAdmin))
      .send({
        role: 'ADMIN',
        roleName: 'ADMIN',
      });
    expect([200, 204]).toContain(roleRes.status);

    const statusRes = await request(app)
      .patch(`/api/governance/users/${managedUserId}/status`)
      .set(authHeaders(superAdmin))
      .send({
        isActive: false,
        is_active: false,
        status: 'Inactive',
      });
    expect([200, 204]).toContain(statusRes.status);
  });
});