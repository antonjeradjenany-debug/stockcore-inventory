import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../app';

describe('Health & Request Context Middleware', () => {
  it('TC-01: GET /api/health returns 200 with DB status and X-Request-ID', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('TC-02: GET /api/non-existent returns 404 with X-Request-ID', async () => {
    const res = await request(app).get('/api/non-existent');

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Route not found');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('TC-03: echoes caller-supplied X-Request-ID header', async () => {
    const customId = 'req-custom-trace-001';
    const res = await request(app)
      .get('/api/health')
      .set('X-Request-ID', customId);

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBe(customId);
  });
});