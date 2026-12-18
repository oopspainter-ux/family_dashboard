import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { cleanupUsers, closeTestDb, createTestUser, type TestUser } from './helpers/supabase.js';

const app = createApp();
const users: TestUser[] = [];

beforeAll(async () => {
  users.push(await createTestUser('auth'));
});

afterAll(async () => {
  await cleanupUsers(users);
  await closeTestDb();
});

describe('인증 미들웨어', () => {
  it('토큰이 없으면 401', async () => {
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: 'UNAUTHORIZED', message: expect.any(String) } });
  });

  it('Bearer 형식이 아니면 401', async () => {
    const res = await request(app).get('/api/v1/me').set('Authorization', `Token ${users[0].token}`);
    expect(res.status).toBe(401);
  });

  it('JWT 모양이 아닌 토큰은 401', async () => {
    const res = await request(app).get('/api/v1/me').set('Authorization', 'Bearer not-a-jwt');
    expect(res.status).toBe(401);
  });

  it('서명이 틀린 토큰은 401', async () => {
    const [header, payload] = users[0].token.split('.');
    const forged = `${header}.${payload}.${'A'.repeat(43)}`;
    const res = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  it('내용을 바꾼 토큰은 401', async () => {
    const [header, payload, signature] = users[0].token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    claims.sub = '00000000-0000-0000-0000-000000000000';
    const tampered = `${header}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${signature}`;
    const res = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${tampered}`);
    expect(res.status).toBe(401);
  });

  it('공개 키를 토큰처럼 보내면 401', async () => {
    const res = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${process.env.SUPABASE_PUBLISHABLE_KEY}`);
    expect(res.status).toBe(401);
  });

  it('인증이 필요한 다른 API도 토큰 없이 401', async () => {
    for (const path of ['/api/v1/households', '/api/v1/households/join', '/api/v1/invites']) {
      const res = await request(app).post(path).send({});
      expect(res.status, path).toBe(401);
    }
  });

  it('올바른 토큰이면 200, 가족이 없으면 household·member가 null', async () => {
    const res = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${users[0].token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      user: { id: users[0].id, email: users[0].email },
      household: null,
      member: null,
    });
  });
});
