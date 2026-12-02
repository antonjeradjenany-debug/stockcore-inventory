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

  it('INC-01 regression: returns 409 with X-Request-ID on duplicate SKU and avoids duplicate products', async () => {
    const sku = 'SKU-INC-01';

    const firstRes = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Incident Test Item',
        sku,
        categoryId,
        category_id: categoryId,
        unitPrice: 50,
        unit_price: 50,
        stockQuantity: 15,
        stock_quantity: 15,
      });

    expect([200, 201]).toContain(firstRes.status);
    expect(extractId(firstRes.body)).toBeTruthy();

    const dupRes = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Duplicate SKU Item',
        sku: `  ${sku.toLowerCase()}  `,
        categoryId,
        category_id: categoryId,
        unitPrice: 60,
        unit_price: 60,
        stockQuantity: 5,
        stock_quantity: 5,
      });

    expect(dupRes.status).toBe(409);
    expect(dupRes.headers['x-request-id']).toBeTruthy();

    const listRes = await request(app)
      .get('/api/products')
      .query({ search: sku })
      .set(authHeaders(admin));
    expect(listRes.status).toBe(200);

    const matching = (listRes.body?.products ?? listRes.body?.data ?? listRes.body ?? []).filter(
      (p: any) => String(p.sku).trim().toUpperCase() === sku
    );
    expect(matching).toHaveLength(1);
  });

  it('INC-04 regression: filters products accurately by categoryId, stockStatus, and combined filters', async () => {
    await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Zero Stock Item',
        sku: 'SKU-INC04-ZERO',
        categoryId,
        category_id: categoryId,
        unitPrice: 15,
        unit_price: 15,
        stockQuantity: 0,
        stock_quantity: 0,
      });

    await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Healthy Stock Item',
        sku: 'SKU-INC04-OK',
        categoryId,
        category_id: categoryId,
        unitPrice: 50,
        unit_price: 50,
        stockQuantity: 50,
        stock_quantity: 50,
      });

    const outOfStockRes = await request(app)
      .get('/api/products')
      .query({ categoryId, stockStatus: 'out_of_stock' })
      .set(authHeaders(admin));

    expect(outOfStockRes.status).toBe(200);
    expect(outOfStockRes.headers['x-request-id']).toBeTruthy();
    const outItems = outOfStockRes.body?.products ?? [];
    expect(outItems.length).toBeGreaterThan(0);
    for (const item of outItems) {
      expect(Number(item.category_id)).toBe(categoryId);
      expect(Number(item.stock_quantity)).toBe(0);
    }

    const inStockRes = await request(app)
      .get('/api/products')
      .query({ categoryId, stockStatus: 'in_stock' })
      .set(authHeaders(admin));

    expect(inStockRes.status).toBe(200);
    const inItems = inStockRes.body?.products ?? [];
    for (const item of inItems) {
      expect(Number(item.category_id)).toBe(categoryId);
      expect(Number(item.stock_quantity)).toBeGreaterThan(Number(item.low_stock_threshold ?? 0));
    }

    const invalidStatusRes = await request(app)
      .get('/api/products')
      .query({ stockStatus: 'unknown_status' })
      .set(authHeaders(admin));
    expect(invalidStatusRes.status).toBe(400);
  });

  it('INC-07 regression: handles valid updates consistently and returns 400 for invalid update payloads', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Update Target Item',
        sku: 'SKU-INC07-001',
        categoryId,
        category_id: categoryId,
        unitPrice: 45,
        unit_price: 45,
        stockQuantity: 12,
        stock_quantity: 12,
      });

    expect([200, 201]).toContain(createRes.status);
    const productId = extractId(createRes.body);
    expect(productId).toBeTruthy();

    const validPatchRes = await request(app)
      .patch(`/api/products/${productId}`)
      .set(authHeaders(admin))
      .send({ name: 'Updated Target Item', unitPrice: 55, unit_price: 55 });

    expect(validPatchRes.status).toBe(200);
    expect(validPatchRes.headers['x-request-id']).toBeTruthy();

    const invalidPatchRes = await request(app)
      .patch(`/api/products/${productId}`)
      .set(authHeaders(admin))
      .send({ unitPrice: -10, unit_price: -10 });

    expect(invalidPatchRes.status).toBe(400);
    expect(invalidPatchRes.headers['x-request-id']).toBeTruthy();
  });
  it('INC-08 regression: paginates across multiple pages without duplicates or missing records', async () => {
    const createdIds: string[] = [];

    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post('/api/products')
        .set(authHeaders(admin))
        .send({
          name: `Paginated Item ${i}`,
          sku: `SKU-INC08-00${i}`,
          categoryId,
          category_id: categoryId,
          unitPrice: 10 * i,
          unit_price: 10 * i,
          stockQuantity: 10 + i,
          stock_quantity: 10 + i,
        });
      expect([200, 201]).toContain(res.status);
      createdIds.push(extractId(res.body));
    }

    const page1Res = await request(app)
      .get('/api/products')
      .query({ search: 'SKU-INC08-', sortBy: 'sku', order: 'asc', page: 1, limit: 2 })
      .set(authHeaders(admin));
    expect(page1Res.status).toBe(200);
    expect(page1Res.headers['x-request-id']).toBeTruthy();

    const page2Res = await request(app)
      .get('/api/products')
      .query({ search: 'SKU-INC08-', sortBy: 'sku', order: 'asc', page: 2, limit: 2 })
      .set(authHeaders(admin));
    expect(page2Res.status).toBe(200);

    const page3Res = await request(app)
      .get('/api/products')
      .query({ search: 'SKU-INC08-', sortBy: 'sku', order: 'asc', page: 3, limit: 2 })
      .set(authHeaders(admin));
    expect(page3Res.status).toBe(200);

    const allReturned = [
      ...(page1Res.body?.products ?? []),
      ...(page2Res.body?.products ?? []),
      ...(page3Res.body?.products ?? []),
    ];
    const returnedIds = allReturned.map((p: any) => p.id);

    expect(returnedIds).toHaveLength(5);
    expect(new Set(returnedIds).size).toBe(5);
    for (const id of createdIds) {
      expect(returnedIds).toContain(id);
    }
    expect(page1Res.body?.pagination?.total).toBe(5);
    expect(page1Res.body?.pagination?.totalPages).toBe(3);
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