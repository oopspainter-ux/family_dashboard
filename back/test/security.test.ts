import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const app = createApp();

describe('CORS (ALLOWED_ORIGINS)', () => {
  it('허용되지 않은 Origin은 403, 허용 헤더 없음', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CORS_NOT_ALLOWED');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('허용되지 않은 Origin의 사전 요청(OPTIONS)도 거부', async () => {
    const res = await request(app)
      .options('/api/v1/me')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'GET');
    expect(res.status).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('허용된 Origin은 허용 헤더를 받아요', async () => {
    const res = await request(app).get('/health').set('Origin', 'http://localhost:5173');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('허용된 Origin의 사전 요청은 204, Authorization 헤더 허용', async () => {
    const res = await request(app)
      .options('/api/v1/me')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-headers']).toMatch(/Authorization/);
  });

  it('Origin 헤더가 없는 요청(서버 간·헬스 체크)은 통과', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });
});

describe('본문 크기 제한·형식', () => {
  it('1MB JSON은 413, 서버는 계속 정상', async () => {
    const big = JSON.stringify({ name: 'x'.repeat(1024 * 1024) });
    const res = await request(app).post('/api/v1/households').set('Content-Type', 'application/json').send(big);
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');

    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
  });

  it('100KB를 조금 넘어도 413', async () => {
    const res = await request(app)
      .post('/api/v1/households')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name: 'x'.repeat(101 * 1024) }));
    expect(res.status).toBe(413);
  });

  it('깨진 JSON은 400 INVALID_JSON', async () => {
    const res = await request(app).post('/api/v1/households').set('Content-Type', 'application/json').send('{"name":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('보안 헤더 (helmet)', () => {
  it('기본 보안 헤더가 붙고 x-powered-by는 없어요', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('API 응답은 Cache-Control: no-store (인증 실패 응답 포함)', async () => {
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('오류 응답', () => {
  it('없는 경로는 404 JSON', async () => {
    const res = await request(app).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
  });

  it.each(['production', 'development'] as const)('예상 못 한 오류는 500, 응답에 내부 정보 없음 (%s)', (nodeEnv) => {
    const handler = errorHandler({ ...loadConfig(), nodeEnv });
    const err = new Error('select * from secret_table at C:\\app\\src\\db.ts:12');
    const res = { headersSent: false, status: vi.fn().mockReturnThis(), json: vi.fn() };
    const req = { method: 'GET', baseUrl: '', path: '/x' } as Request;

    handler(err, req, res as unknown as Response, (() => {}) as NextFunction);

    expect(res.status).toHaveBeenCalledWith(500);
    const body = JSON.stringify(res.json.mock.calls[0][0]);
    expect(body).toContain('INTERNAL_ERROR');
    expect(body).not.toMatch(/secret_table|db\.ts|stack|at /);
  });
});

describe('설정 검증', () => {
  it('ALLOWED_ORIGINS에 경로가 붙은 주소는 거부', () => {
    expect(() =>
      loadConfig({ ...process.env, ALLOWED_ORIGINS: 'http://localhost:5173/app' }),
    ).toThrow(/ALLOWED_ORIGINS/);
  });

  it('오류 메시지에 환경 변수 값을 넣지 않아요', () => {
    expect(() => loadConfig({ SUPABASE_URL: 'not a url', SUPABASE_PUBLISHABLE_KEY: '' })).toThrow(
      /SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY/,
    );
    try {
      loadConfig({ SUPABASE_URL: 'not a url' });
    } catch (e) {
      expect((e as Error).message).not.toContain('not a url');
    }
  });
});
