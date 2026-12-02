import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../app';
import { cleanAndSeedTestDb } from './helpers/dbHelper';

beforeEach(async () => {
  await cleanAndSeedTestDb();
});

describe('Authentication Endpoints (/api/auth)', () => {
  it('TC-04: registers a new user with valid payload', async () => {
    const res = await request(app).post('/api/auth/register').send({
      fullName: 'New Staff Member',
      email: 'new.staff@stockcore.local',
      password: 'Password123',
      confirmPassword: 'Password123',
    });

    expect(res.status).toBe(201);
    expect(res.body.user?.role).toBe('STAFF');
  });

  it('TC-05: rejects duplicate email registration', async () => {
    const payload = {
      fullName: 'Duplicate User',
      email: 'dup.user@stockcore.local',
      password: 'Password123',
      confirmPassword: 'Password123',
    };

    await request(app).post('/api/auth/register').send(payload);
    const dupRes = await request(app).post('/api/auth/register').send(payload);

    expect([400, 409]).toContain(dupRes.status);
  });

  it('TC-06: rejects invalid email or weak password', async () => {
    const res = await request(app).post('/api/auth/register').send({
      fullName: 'Bad Input',
      email: 'not-an-email',
      password: '123',
    });

    expect(res.status).toBe(400);
  });

  it('TC-07: logs in with valid credentials', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: 'staff.test@stockcore.local',
      password: 'TestPassword@123',
    });

    expect(res.status).toBe(200);
  });

  it('TC-08: rejects login with wrong password', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: 'staff.test@stockcore.local',
      password: 'WrongPassword@999',
    });

    expect(res.status).toBe(401);
  });

  it('TC-09 & TC-10: handles refresh, logout, and forgot/reset password flow', async () => {
    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'staff.test@stockcore.local',
      password: 'TestPassword@123',
    });
    const refreshToken = loginRes.body?.refreshToken;

    const refreshRes = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken });
    expect(refreshRes.status).toBe(200);

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .send({ refreshToken });
    expect(logoutRes.status).toBe(200);

    const forgotRes = await request(app).post('/api/auth/forgot-password').send({
      email: 'staff.test@stockcore.local',
    });
    expect(forgotRes.status).toBe(200);

    const badResetRes = await request(app).post('/api/auth/reset-password').send({
      token: 'invalid-or-expired-token',
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    expect(badResetRes.status).toBe(400);
  });
});