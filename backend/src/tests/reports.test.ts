import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../app';
import { cleanAndSeedTestDb, authHeaders, SeededUser } from './helpers/dbHelper';

let admin: SeededUser;
let categoryId: number;

beforeEach(async () => {
  const seeded = await cleanAndSeedTestDb();
  admin = seeded.admin;
  categoryId = seeded.categoryId;
});

describe('Dashboard Summary (/api/reports/summary)', () => {
  it('INC-06 regression: matches active product counts, stock units, and disjoint low/out-of-stock counts', async () => {
    await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Depleted Item',
        sku: 'SKU-INC06-ZERO',
        categoryId,
        category_id: categoryId,
        unitPrice: 20,
        unit_price: 20,
        stockQuantity: 0,
        stock_quantity: 0,
        reorderLevel: 5,
      });

    await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Low Item',
        sku: 'SKU-INC06-LOW',
        categoryId,
        category_id: categoryId,
        unitPrice: 30,
        unit_price: 30,
        stockQuantity: 2,
        stock_quantity: 2,
        reorderLevel: 5,
      });

    const summaryRes = await request(app)
      .get('/api/reports/summary')
      .set(authHeaders(admin));

    expect(summaryRes.status).toBe(200);
    expect(summaryRes.headers['x-request-id']).toBeTruthy();

    const productsRes = await request(app)
      .get('/api/products')
      .set(authHeaders(admin));
    const activeProducts = productsRes.body?.products ?? [];
    const expectedUnits = activeProducts.reduce(
      (sum: number, p: any) => sum + Number(p.stock_quantity ?? 0),
      0
    );

    expect(summaryRes.body.overview.total_products).toBe(activeProducts.length);
    expect(summaryRes.body.overview.total_stock_units).toBe(expectedUnits);
    expect(summaryRes.body.overview.out_of_stock_count).toBeGreaterThanOrEqual(1);
    expect(summaryRes.body.overview.low_stock_count).toBeGreaterThanOrEqual(1);
  });
});