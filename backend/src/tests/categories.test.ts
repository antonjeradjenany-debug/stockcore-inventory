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
let categoryId: number;

function extractId(body: unknown): number | string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  if (record.id !== undefined) return record.id as number | string;
  if (record.category && typeof record.category === 'object') {
    const cat = record.category as Record<string, unknown>;
    if (cat.id !== undefined) return cat.id as number | string;
  }
  if (record.data && typeof record.data === 'object') {
    const data = record.data as Record<string, unknown>;
    if (data.id !== undefined) return data.id as number | string;
    if (data.category && typeof data.category === 'object') {
      const cat = data.category as Record<string, unknown>;
      if (cat.id !== undefined) return cat.id as number | string;
    }
  }
  return undefined;
}

beforeEach(async () => {
  const seeded = await cleanAndSeedTestDb();
  superAdmin = seeded.superAdmin;
  admin = seeded.admin;
  staff = seeded.staff;
  categoryId = seeded.categoryId;
});

describe('Categories Endpoints (/api/categories)', () => {
  it('returns 401 for unauthenticated category requests', async () => {
    const res = await request(app).get('/api/categories');
    expect(res.status).toBe(401);
  });

  it('allows authenticated users (STAFF, ADMIN, SUPER_ADMIN) to list and fetch a category', async () => {
    const listRes = await request(app)
      .get('/api/categories')
      .set(authHeaders(staff));
    expect(listRes.status).toBe(200);

    const byIdRes = await request(app)
      .get(`/api/categories/${categoryId}`)
      .set(authHeaders(staff));
    expect(byIdRes.status).toBe(200);
  });

  it('denies STAFF from creating, updating, or deleting categories', async () => {
    const createRes = await request(app)
      .post('/api/categories')
      .set(authHeaders(staff))
      .send({
        name: 'Staff Blocked Category',
        description: 'Should be forbidden for STAFF',
      });
    expect(createRes.status).toBe(403);

    const patchRes = await request(app)
      .patch(`/api/categories/${categoryId}`)
      .set(authHeaders(staff))
      .send({ name: 'Staff Attempted Rename' });
    expect(patchRes.status).toBe(403);

    const deleteRes = await request(app)
      .delete(`/api/categories/${categoryId}`)
      .set(authHeaders(staff));
    expect(deleteRes.status).toBe(403);
  });

  it('allows ADMIN and SUPER_ADMIN to create, update, and delete a category', async () => {
    const uniqueSuffix = Date.now();
    const createRes = await request(app)
      .post('/api/categories')
      .set(authHeaders(admin))
      .send({
        name: `Electronics ${uniqueSuffix}`,
        description: 'Electronic items and accessories',
      });
    expect([200, 201]).toContain(createRes.status);

    const createdId = extractId(createRes.body);
    expect(createdId).toBeDefined();

    const patchRes = await request(app)
      .patch(`/api/categories/${createdId}`)
      .set(authHeaders(admin))
      .send({
        name: `Electronics Updated ${uniqueSuffix}`,
        description: 'Updated description',
      });
    expect([200, 204]).toContain(patchRes.status);

    const deleteRes = await request(app)
      .delete(`/api/categories/${createdId}`)
      .set(authHeaders(superAdmin));
    expect([200, 204]).toContain(deleteRes.status);
  });

  it('handles non-existent or malformed category IDs cleanly', async () => {
    const notFoundRes = await request(app)
      .get('/api/categories/999999')
      .set(authHeaders(admin));
    expect([400, 404]).toContain(notFoundRes.status);

    const invalidIdRes = await request(app)
      .get('/api/categories/not-a-valid-id')
      .set(authHeaders(admin));
    expect([400, 404]).toContain(invalidIdRes.status);
  });
});