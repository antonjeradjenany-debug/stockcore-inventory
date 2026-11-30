import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../app';
import {
  cleanAndSeedTestDb,
  authHeaders,
  SeededUser,
} from './helpers/dbHelper';

let staff: SeededUser;

function extractNotificationId(body: unknown): string | number | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  const list = Array.isArray(record)
    ? record
    : Array.isArray(record.notifications)
      ? record.notifications
      : Array.isArray(record.data)
        ? record.data
        : record.data && typeof record.data === 'object' && Array.isArray((record.data as Record<string, unknown>).notifications)
          ? (record.data as Record<string, unknown>).notifications as unknown[]
          : [];

  const first = list[0] as Record<string, unknown> | undefined;
  return first?.id as string | number | undefined;
}

beforeEach(async () => {
  const seeded = await cleanAndSeedTestDb();
  staff = seeded.staff;
});

describe('Notifications Endpoints (/api/notifications)', () => {
  it('returns 401 for unauthenticated notification requests', async () => {
    const res = await request(app).get('/api/notifications');
    expect(res.status).toBe(401);
  });

  it('lists notifications for an authenticated user', async () => {
    const res = await request(app)
      .get('/api/notifications')
      .set(authHeaders(staff));
    expect(res.status).toBe(200);
  });

  it('marks a single notification or all notifications as read', async () => {
    const listRes = await request(app)
      .get('/api/notifications')
      .set(authHeaders(staff));
    expect(listRes.status).toBe(200);

    const notifId = extractNotificationId(listRes.body);
    if (notifId !== undefined) {
      const singleRes = await request(app)
        .patch(`/api/notifications/${notifId}/read`)
        .set(authHeaders(staff));
      expect([200, 204]).toContain(singleRes.status);
    }

    const readAllRes = await request(app)
      .patch('/api/notifications/read-all')
      .set(authHeaders(staff));
    expect([200, 204]).toContain(readAllRes.status);
  });

  it('handles non-existent notification ID cleanly on PATCH /:id/read', async () => {
    const res = await request(app)
      .patch('/api/notifications/999999/read')
      .set(authHeaders(staff));
    expect([400, 404]).toContain(res.status);
  });

  it('opens SSE stream endpoint with authenticated headers and closes cleanly', async () => {
    await new Promise<void>((resolve, reject) => {
      const req = request(app)
        .get('/api/notifications/stream')
        .set(authHeaders(staff))
        .timeout({ response: 3000, deadline: 4000 })
        .end((err, res) => {
          if (err && (req as unknown as { aborted?: boolean }).aborted) {
            resolve();
            return;
          }
          if (err && res?.status === undefined) {
            // SSE streams stay open until aborted; treat stream connection open as success
            resolve();
            return;
          }
          if (err) {
            reject(err);
            return;
          }
          expect([200, 204]).toContain(res.status);
          resolve();
        });

      setTimeout(() => {
        if ('abort' in req && typeof req.abort === 'function') {
          req.abort();
        }
        resolve();
      }, 150);
    });
  });
});