import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../app';
import {
  cleanAndSeedTestDb,
  authHeaders,
  SeededUser,
} from './helpers/dbHelper';

let staff: SeededUser;

beforeEach(async () => {
  const seeded = await cleanAndSeedTestDb();
  staff = seeded.staff;
});

describe('Profile Endpoints (/api/profile)', () => {
  it('returns 401 for unauthenticated profile requests', async () => {
    const res = await request(app).get('/api/profile');
    expect(res.status).toBe(401);
  });

  it('fetches the authenticated user profile', async () => {
    const res = await request(app)
      .get('/api/profile')
      .set(authHeaders(staff));

    expect(res.status).toBe(200);
    expect(res.body.email).toBe(staff.email);
    expect(res.body.role).toBe('STAFF');
  });

  it('updates fullName on PATCH /api/profile and rejects short or empty names', async () => {
    const badRes = await request(app)
      .patch('/api/profile')
      .set(authHeaders(staff))
      .send({ fullName: 'A' });
    expect(badRes.status).toBe(400);

    const updatedName = 'Updated Staff Name';
    const okRes = await request(app)
      .patch('/api/profile')
      .set(authHeaders(staff))
      .send({ fullName: updatedName });

    expect(okRes.status).toBe(200);
    expect(okRes.body.profile?.fullName).toBe(updatedName);
  });

  it('validates and updates password on POST /api/profile/change-password', async () => {
    const mismatchRes = await request(app)
      .post('/api/profile/change-password')
      .set(authHeaders(staff))
      .send({
        currentPassword: staff.password,
        newPassword: 'NewPassword123',
        confirmPassword: 'DifferentPassword123',
      });
    expect(mismatchRes.status).toBe(400);

    const weakRes = await request(app)
      .post('/api/profile/change-password')
      .set(authHeaders(staff))
      .send({
        currentPassword: staff.password,
        newPassword: 'weak',
        confirmPassword: 'weak',
      });
    expect(weakRes.status).toBe(400);

    const wrongCurrentRes = await request(app)
      .post('/api/profile/change-password')
      .set(authHeaders(staff))
      .send({
        currentPassword: 'WrongCurrentPassword1!',
        newPassword: 'NewPassword123',
        confirmPassword: 'NewPassword123',
      });
    expect(wrongCurrentRes.status).toBe(400);

    const nextPassword = 'NewStrongPassword123';
    const okRes = await request(app)
      .post('/api/profile/change-password')
      .set(authHeaders(staff))
      .send({
        currentPassword: staff.password,
        newPassword: nextPassword,
        confirmPassword: nextPassword,
      });
    expect(okRes.status).toBe(200);

    // Verify login works with the newly updated password
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({
        email: staff.email,
        password: nextPassword,
      });
    expect(loginRes.status).toBe(200);
  });
});