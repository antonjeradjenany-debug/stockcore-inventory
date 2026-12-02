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

beforeEach(async () => {
  const seeded = await cleanAndSeedTestDb();
  superAdmin = seeded.superAdmin;
  admin = seeded.admin;
  staff = seeded.staff;
  categoryId = seeded.categoryId;
});

describe('Role-Based Access Control (RBAC)', () => {
  it('TC-11: returns 401 for unauthenticated request to protected route', async () => {
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(401);
  });

  it('TC-12: allows STAFF to read products and stock adjustments', async () => {
    const productsRes = await request(app)
      .get('/api/products')
      .set(authHeaders(staff));
    const adjustmentsRes = await request(app)
      .get('/api/stock-adjustments')
      .set(authHeaders(staff));

    expect(productsRes.status).toBe(200);
    expect(adjustmentsRes.status).toBe(200);
  });

  it('TC-13 & TC-14: denies STAFF from creating, updating, or deleting products', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .set(authHeaders(staff))
      .send({
        name: 'Staff Blocked Item',
        sku: 'SKU-STAFF-001',
        categoryId,
        category_id: categoryId,
        unitPrice: 25,
        unit_price: 25,
        stockQuantity: 10,
        stock_quantity: 10,
      });
    expect(createRes.status).toBe(403);

    const createdByAdmin = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Admin Item',
        sku: 'SKU-ADMIN-001',
        categoryId,
        category_id: categoryId,
        unitPrice: 30,
        unit_price: 30,
        stockQuantity: 15,
        stock_quantity: 15,
      });

    const productId = createdByAdmin.body?.id || createdByAdmin.body?.data?.id;

    const patchRes = await request(app)
      .patch(`/api/products/${productId}`)
      .set(authHeaders(staff))
      .send({ name: 'Hacked Name' });
    expect(patchRes.status).toBe(403);

    const deleteRes = await request(app)
      .delete(`/api/products/${productId}`)
      .set(authHeaders(staff));
    expect(deleteRes.status).toBe(403);
  });

  it('TC-15: allows ADMIN to create product but denies deleting product', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Admin Created Item',
        sku: 'SKU-ADMIN-002',
        categoryId,
        category_id: categoryId,
        unitPrice: 50,
        unit_price: 50,
        stockQuantity: 20,
        stock_quantity: 20,
      });
    expect([200, 201]).toContain(createRes.status);

    const productId = createRes.body?.id || createRes.body?.data?.id;
    const deleteRes = await request(app)
      .delete(`/api/products/${productId}`)
      .set(authHeaders(admin));
    expect(deleteRes.status).toBe(403);
  });

  it('TC-16: denies STAFF access to admin-only /api/inventory/transactions', async () => {
    const getRes = await request(app)
      .get('/api/inventory/transactions')
      .set(authHeaders(staff));
    expect(getRes.status).toBe(403);

    const adminGetRes = await request(app)
      .get('/api/inventory/transactions')
      .set(authHeaders(superAdmin));
    expect(adminGetRes.status).toBe(200);
  });

  it('INC-03 verification: enforces 403 for STAFF and grants ADMIN/SUPER_ADMIN access on restricted routes', async () => {
    const staffGovRes = await request(app)
      .get('/api/governance/users')
      .set(authHeaders(staff));
    expect(staffGovRes.status).toBe(403);
    expect(staffGovRes.headers['x-request-id']).toBeTruthy();

    const staffAuditRes = await request(app)
      .get('/api/audit-logs')
      .set(authHeaders(staff));
    expect(staffAuditRes.status).toBe(403);
    expect(staffAuditRes.headers['x-request-id']).toBeTruthy();

    const adminAuditRes = await request(app)
      .get('/api/audit-logs')
      .set(authHeaders(admin));
    expect(adminAuditRes.status).toBe(200);

    const superAdminGovRes = await request(app)
      .get('/api/governance/users')
      .set(authHeaders(superAdmin));
    expect(superAdminGovRes.status).toBe(200);
  });
});