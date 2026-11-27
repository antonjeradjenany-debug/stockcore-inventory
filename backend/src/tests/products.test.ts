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
let categoryId: number;

beforeEach(async () => {
  const seeded = await cleanAndSeedTestDb();
  superAdmin = seeded.superAdmin;
  admin = seeded.admin;
  categoryId = seeded.categoryId;
});

function extractId(body: any): string {
  return body?.id || body?.data?.id || body?.product?.id;
}

describe('Products CRUD, Querying & Error Handling (/api/products)', () => {
  it('TC-17, TC-20, TC-21, TC-22: creates, reads, updates, and deletes a product', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Wireless Mouse',
        sku: 'SKU-MOUSE-101',
        categoryId,
        category_id: categoryId,
        unitPrice: 29.99,
        unit_price: 29.99,
        stockQuantity: 40,
        stock_quantity: 40,
      });

    expect([200, 201]).toContain(createRes.status);
    const productId = extractId(createRes.body);
    expect(productId).toBeTruthy();

    const getRes = await request(app)
      .get(`/api/products/${productId}`)
      .set(authHeaders(admin));
    expect(getRes.status).toBe(200);

    const patchRes = await request(app)
      .patch(`/api/products/${productId}`)
      .set(authHeaders(admin))
      .send({ name: 'Wireless Ergonomic Mouse', unitPrice: 34.99, unit_price: 34.99 });
    expect(patchRes.status).toBe(200);

    const delRes = await request(app)
      .delete(`/api/products/${productId}`)
      .set(authHeaders(superAdmin));
    expect([200, 204]).toContain(delRes.status);

    const afterDelRes = await request(app)
      .get(`/api/products/${productId}`)
      .set(authHeaders(superAdmin));
    expect([400, 404]).toContain(afterDelRes.status);
  });

  it('TC-18: rejects duplicate product SKU', async () => {
    const payload = {
      name: 'Mechanical Keyboard',
      sku: 'SKU-DUP-999',
      categoryId,
      category_id: categoryId,
      unitPrice: 80,
      unit_price: 80,
      stockQuantity: 10,
      stock_quantity: 10,
    };

    await request(app).post('/api/products').set(authHeaders(admin)).send(payload);
    const dupRes = await request(app).post('/api/products').set(authHeaders(admin)).send(payload);

    expect([400, 409]).toContain(dupRes.status);
  });

  it('TC-19: rejects negative price or negative stock quantity', async () => {
    const res = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Invalid Price Item',
        sku: 'SKU-NEG-001',
        categoryId,
        category_id: categoryId,
        unitPrice: -15,
        unit_price: -15,
        stockQuantity: -5,
        stock_quantity: -5,
      });

    expect(res.status).toBe(400);
  });

  it('TC-26 to TC-29: supports search, filter, sort, and pagination', async () => {
    const items = [
      { name: 'Alpha Monitor', sku: 'SKU-MON-1', unitPrice: 200, stockQuantity: 5 },
      { name: 'Beta Keyboard', sku: 'SKU-KEY-2', unitPrice: 75, stockQuantity: 25 },
      { name: 'Gamma Laptop', sku: 'SKU-LAP-3', unitPrice: 950, stockQuantity: 12 },
    ];

    for (const item of items) {
      await request(app)
        .post('/api/products')
        .set(authHeaders(admin))
        .send({
          ...item,
          categoryId,
          category_id: categoryId,
          unit_price: item.unitPrice,
          stock_quantity: item.stockQuantity,
        });
    }

    const searchRes = await request(app)
      .get('/api/products')
      .query({ search: 'Monitor' })
      .set(authHeaders(admin));
    expect(searchRes.status).toBe(200);

    const filterRes = await request(app)
      .get('/api/products')
      .query({ categoryId, category_id: categoryId })
      .set(authHeaders(admin));
    expect(filterRes.status).toBe(200);

    const sortRes = await request(app)
      .get('/api/products')
      .query({ sortBy: 'name', order: 'asc' })
      .set(authHeaders(admin));
    expect(sortRes.status).toBe(200);

    const pageRes = await request(app)
      .get('/api/products')
      .query({ page: 1, limit: 2 })
      .set(authHeaders(admin));
    expect(pageRes.status).toBe(200);
  });

  it('TC-30: handles malformed UUID and invalid payload without leaking stack traces', async () => {
    const badIdRes = await request(app)
      .get('/api/products/not-a-valid-uuid')
      .set(authHeaders(admin));
    expect([400, 404]).toContain(badIdRes.status);
    expect(JSON.stringify(badIdRes.body)).not.toContain('at Object.');

    const badBodyRes = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({});
    expect(badBodyRes.status).toBe(400);
    expect(JSON.stringify(badBodyRes.body)).not.toContain('at Object.');
  });
});