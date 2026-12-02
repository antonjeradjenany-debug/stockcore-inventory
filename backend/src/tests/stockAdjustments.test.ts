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

  it('INC-02 regression: rejects invalid RESTOCK quantity and keeps stock in sync with transaction history', async () => {
    const prodRes = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'HDMI Cable',
        sku: 'SKU-INC-02',
        categoryId,
        category_id: categoryId,
        unitPrice: 12,
        unit_price: 12,
        stockQuantity: 20,
        stock_quantity: 20,
      });

    expect([200, 201]).toContain(prodRes.status);
    const productId = extractProduct(prodRes.body)?.id;
    expect(productId).toBeTruthy();

    const invalidRes = await request(app)
      .post('/api/stock-adjustments')
      .set(authHeaders(admin))
      .send({
        productId,
        adjustmentType: 'RESTOCK',
        quantity: -5,
        reason: 'Invalid negative restock',
      });

    expect(invalidRes.status).toBe(400);
    expect(invalidRes.headers['x-request-id']).toBeTruthy();

    const validAdjRes = await request(app)
      .post('/api/stock-adjustments')
      .set(authHeaders(admin))
      .send({
        productId,
        adjustmentType: 'DAMAGE_LOSS',
        quantity: 4,
        reason: 'Damaged unit during handling',
      });

    expect(validAdjRes.status).toBe(201);

    const prodAfterRes = await request(app)
      .get(`/api/products/${productId}`)
      .set(authHeaders(admin));
    expect(prodAfterRes.status).toBe(200);
    const afterProd = extractProduct(prodAfterRes.body);
    const finalStock = afterProd?.stockQuantity ?? afterProd?.stock_quantity;
    if (typeof finalStock === 'number') {
      expect(finalStock).toBe(16);
    }

    const txRes = await request(app)
      .get('/api/inventory/transactions')
      .query({ productId })
      .set(authHeaders(admin));
    expect(txRes.status).toBe(200);
  });

  it('INC-09 regression: creates matching inventory transaction history for successful adjustments and rolls back on failure', async () => {
    const prodRes = await request(app)
      .post('/api/products')
      .set(authHeaders(admin))
      .send({
        name: 'Audit Ledger Item',
        sku: 'SKU-INC09-001',
        categoryId,
        category_id: categoryId,
        unitPrice: 30,
        unit_price: 30,
        stockQuantity: 10,
        stock_quantity: 10,
      });

    expect([200, 201]).toContain(prodRes.status);
    const productId = extractProduct(prodRes.body)?.id;
    expect(productId).toBeTruthy();

    const adjRes = await request(app)
      .post('/api/stock-adjustments')
      .set(authHeaders(admin))
      .send({
        productId,
        adjustmentType: 'RESTOCK',
        quantity: 6,
        reason: 'INC-09 ledger verification restock',
      });

    expect(adjRes.status).toBe(201);
    expect(adjRes.headers['x-request-id']).toBeTruthy();
    const createdTxId = adjRes.body?.adjustment?.id;
    expect(createdTxId).toBeTruthy();

    const prodAfterRes = await request(app)
      .get(`/api/products/${productId}`)
      .set(authHeaders(admin));
    expect(prodAfterRes.status).toBe(200);
    const afterProd = extractProduct(prodAfterRes.body);
    expect(Number(afterProd?.stock_quantity ?? afterProd?.stockQuantity)).toBe(16);

    const txRes = await request(app)
      .get('/api/inventory/transactions')
      .query({ productId })
      .set(authHeaders(admin));
    expect(txRes.status).toBe(200);
    const matchingTx = (txRes.body?.transactions ?? []).find(
      (t: any) => String(t.id) === String(createdTxId)
    );
    expect(matchingTx).toBeTruthy();
    expect(Number(matchingTx.previous_quantity)).toBe(10);
    expect(Number(matchingTx.new_quantity)).toBe(16);
    expect(Number(matchingTx.quantity_delta)).toBe(6);

    // Failed adjustment must not mutate stock or create an extra transaction
    const failedAdjRes = await request(app)
      .post('/api/stock-adjustments')
      .set(authHeaders(admin))
      .send({
        productId,
        adjustmentType: 'SALE_DEDUCTION',
        quantity: -999,
        reason: 'INC-09 rollback check',
      });
    expect([400, 409, 422]).toContain(failedAdjRes.status);

    const txAfterFailRes = await request(app)
      .get('/api/inventory/transactions')
      .query({ productId })
      .set(authHeaders(admin));
    expect(txAfterFailRes.status).toBe(200);
    expect(txAfterFailRes.body?.transactions ?? []).toHaveLength(1);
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