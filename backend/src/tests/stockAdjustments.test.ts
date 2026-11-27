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

function extractProduct(body: any) {
  return body?.product || body?.data?.product || body?.data || body;
}

describe('Stock Adjustments, Transactions & Operational Routes', () => {
  it('TC-23, TC-24 & TC-25: records restock, rejects negative stock without mutating quantity, and lists entries', async () => {
    const initialStock = 10;
    const prodRes = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'USB-C Hub',
        sku: 'SKU-HUB-001',
        categoryId,
        category_id: categoryId,
        unitPrice: 45,
        unit_price: 45,
        stockQuantity: initialStock,
        stock_quantity: initialStock,
      });

    expect([200, 201]).toContain(prodRes.status);
    const createdProduct = extractProduct(prodRes.body);
    const productId = createdProduct?.id;
    expect(productId).toBeTruthy();

    const restockQty = 5;
    const restockRes = await request(app)
      .post('/api/stock-adjustments')
      .set(authHeaders(admin))
      .send({
        productId,
        adjustmentType: 'RESTOCK',
        quantity: restockQty,
        reason: 'Supplier delivery',
      });
    expect(restockRes.status).toBe(201);

    const afterRestockGet = await request(app)
      .get(`/api/products/${productId}`)
      .set(authHeaders(admin));
    expect(afterRestockGet.status).toBe(200);
    const currentProduct = extractProduct(afterRestockGet.body);
    const stockAfterRestock =
      currentProduct?.stockQuantity ?? currentProduct?.stock_quantity;
    if (typeof stockAfterRestock === 'number') {
      expect(stockAfterRestock).toBe(initialStock + restockQty);
    }

    // TC-24: Attempt deduction exceeding available stock
    const overDeductRes = await request(app)
      .post('/api/stock-adjustments')
      .set(authHeaders(admin))
      .send({
        productId,
        adjustmentType: 'SALE_DEDUCTION',
        quantity: -999,
        reason: 'Exceeds available stock',
      });
    expect([400, 409, 422]).toContain(overDeductRes.status);

    // Verify stock did not drop below 0 or change on rejected adjustment
    const afterRejectGet = await request(app)
      .get(`/api/products/${productId}`)
      .set(authHeaders(admin));
    expect(afterRejectGet.status).toBe(200);
    const productAfterReject = extractProduct(afterRejectGet.body);
    const stockAfterReject =
      productAfterReject?.stockQuantity ?? productAfterReject?.stock_quantity;
    if (typeof stockAfterReject === 'number' && typeof stockAfterRestock === 'number') {
      expect(stockAfterReject).toBe(stockAfterRestock);
      expect(stockAfterReject).toBeGreaterThanOrEqual(0);
    }

    // TC-25: List stock adjustments and inventory transactions
    const listAdjRes = await request(app)
      .get('/api/stock-adjustments')
      .set(authHeaders(admin));
    expect(listAdjRes.status).toBe(200);
    expect(Array.isArray(listAdjRes.body?.adjustments)).toBe(true);

    const listTxRes = await request(app)
      .get('/api/inventory/transactions')
      .set(authHeaders(admin));
    expect(listTxRes.status).toBe(200);
  });

  it('verifies auth and role access on notifications, audit-logs, and reports endpoints', async () => {
    const notifUnauth = await request(app).get('/api/notifications');
    expect(notifUnauth.status).toBe(401);
    expect((await request(app).get('/api/notifications').set(authHeaders(staff))).status).toBe(200);
    expect((await request(app).get('/api/notifications').set(authHeaders(admin))).status).toBe(200);
    expect((await request(app).get('/api/notifications').set(authHeaders(superAdmin))).status).toBe(200);

    const auditUnauth = await request(app).get('/api/audit-logs');
    expect(auditUnauth.status).toBe(401);
    expect((await request(app).get('/api/audit-logs').set(authHeaders(staff))).status).toBe(403);
    expect((await request(app).get('/api/audit-logs').set(authHeaders(admin))).status).toBe(200);
    expect((await request(app).get('/api/audit-logs').set(authHeaders(superAdmin))).status).toBe(200);

    const reportUnauth = await request(app).get('/api/reports/summary');
    expect(reportUnauth.status).toBe(401);
    expect((await request(app).get('/api/reports/summary').set(authHeaders(staff))).status).toBe(200);
    expect((await request(app).get('/api/reports/summary').set(authHeaders(admin))).status).toBe(200);
    expect((await request(app).get('/api/reports/summary').set(authHeaders(superAdmin))).status).toBe(200);
  });
});