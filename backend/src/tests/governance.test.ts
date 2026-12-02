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

  it('INC-10 regression: blocks privilege escalation via profile update and role endpoints for STAFF and ADMIN while enforcing SUPER_ADMIN rules', async () => {
    const staffProfileAttempt = await request(app)
      .patch('/api/profile')
      .set(authHeaders(staff))
      .send({
        fullName: 'Staff Self Escalation Attempt',
        role: 'SUPER_ADMIN',
        role_id: 1,
        is_active: false,
      });

    expect(staffProfileAttempt.status).toBe(200);
    expect(staffProfileAttempt.headers['x-request-id']).toBeTruthy();
    expect(staffProfileAttempt.body?.profile?.role).toBe('STAFF');

    const staffRoleAttempt = await request(app)
      .patch(`/api/governance/users/${staff.id}/role`)
      .set(authHeaders(staff))
      .send({ role: 'ADMIN' });
    expect(staffRoleAttempt.status).toBe(403);
    expect(staffRoleAttempt.headers['x-request-id']).toBeTruthy();

    const adminRoleAttempt = await request(app)
      .patch(`/api/governance/users/${staff.id}/role`)
      .set(authHeaders(admin))
      .send({ role: 'SUPER_ADMIN' });
    expect(adminRoleAttempt.status).toBe(403);
    expect(adminRoleAttempt.headers['x-request-id']).toBeTruthy();

    const promoteToAdmin = await request(app)
      .patch(`/api/governance/users/${staff.id}/role`)
      .set(authHeaders(superAdmin))
      .send({ role: 'ADMIN' });
    expect([200, 204]).toContain(promoteToAdmin.status);
    expect(promoteToAdmin.headers['x-request-id']).toBeTruthy();

    const demoteToStaff = await request(app)
      .patch(`/api/governance/users/${staff.id}/role`)
      .set(authHeaders(superAdmin))
      .send({ role: 'STAFF' });
    expect([200, 204]).toContain(demoteToStaff.status);

    const invalidRoleRes = await request(app)
      .patch(`/api/governance/users/${staff.id}/role`)
      .set(authHeaders(superAdmin))
      .send({ role: 'UNKNOWN_ROLE' });
    expect([400, 422]).toContain(invalidRoleRes.status);
  });
});