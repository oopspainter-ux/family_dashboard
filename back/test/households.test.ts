import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { cleanupUsers, closeTestDb, createTestUser, expireInvites, type TestUser } from './helpers/supabase.js';

const app = createApp();
const created: TestUser[] = [];
let admin: TestUser; // 가족을 만드는 사람
let joiner: TestUser; // 초대 코드로 합류하는 사람
let other: TestUser; // 사용된·만료된 코드를 시도하는 사람

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });

beforeAll(async () => {
  admin = await createTestUser('admin');
  joiner = await createTestUser('joiner');
  other = await createTestUser('other');
  created.push(admin, joiner, other);
});

afterAll(async () => {
  await cleanupUsers(created);
  await closeTestDb();
});

describe('가입 → 가족 생성 → 초대 발급 → 합류', () => {
  let householdId: string;
  let code: string;

  it('가족이 없으면 초대 코드를 발급할 수 없어요 (403 NO_HOUSEHOLD)', async () => {
    const res = await request(app).post('/api/v1/invites').set(auth(admin)).send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NO_HOUSEHOLD');
  });

  it('가족을 만들면 201, 만든 사람은 관리자', async () => {
    const res = await request(app).post('/api/v1/households').set(auth(admin)).send({ name: '  우리 집  ' });
    expect(res.status).toBe(201);
    expect(res.body.household).toMatchObject({ name: '우리 집', timezone: 'Asia/Seoul' });
    householdId = res.body.household.id;

    const me = await request(app).get('/api/v1/me').set(auth(admin));
    expect(me.status).toBe(200);
    expect(me.body.household.id).toBe(householdId);
    expect(me.body.member.role).toBe('admin');
  });

  it('이미 가족이 있으면 가족을 또 만들 수 없어요 (409)', async () => {
    const res = await request(app).post('/api/v1/households').set(auth(admin)).send({ name: '두 번째 집' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_IN_HOUSEHOLD');
  });

  it('관리자는 초대 코드를 발급받아요 (201, 12자)', async () => {
    const res = await request(app).post('/api/v1/invites').set(auth(admin)).send({});
    expect(res.status).toBe(201);
    expect(res.body.code).toMatch(/^[A-HJKMNP-Z2-9]{12}$/);
    code = res.body.code;
  });

  it('다른 사용자가 코드로 합류하면 보호자(parent)가 돼요', async () => {
    // 소문자·하이픈을 섞어 적어도 받아들여요
    const typed = `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`.toLowerCase();
    const res = await request(app).post('/api/v1/households/join').set(auth(joiner)).send({ code: typed });
    expect(res.status).toBe(200);
    expect(res.body.household.id).toBe(householdId);

    const me = await request(app).get('/api/v1/me').set(auth(joiner));
    expect(me.body.household.id).toBe(householdId);
    expect(me.body.member.role).toBe('parent');
  });

  it('보호자(parent)는 초대 코드를 발급할 수 없어요 (403)', async () => {
    const res = await request(app).post('/api/v1/invites').set(auth(joiner)).send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('합류한 사용자도 가족을 새로 만들 수 없어요 (409)', async () => {
    const res = await request(app).post('/api/v1/households').set(auth(joiner)).send({ name: '새 집' });
    expect(res.status).toBe(409);
  });

  it('이미 사용된 코드는 거부 (409 INVITE_USED)', async () => {
    const res = await request(app).post('/api/v1/households/join').set(auth(other)).send({ code });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVITE_USED');
  });

  it('만료된 코드는 거부 (410 INVITE_EXPIRED)', async () => {
    const issued = await request(app).post('/api/v1/invites').set(auth(admin)).send({});
    expect(issued.status).toBe(201);
    await expireInvites(householdId);

    const res = await request(app).post('/api/v1/households/join').set(auth(other)).send({ code: issued.body.code });
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('INVITE_EXPIRED');
  });

  it('없는 코드는 거부 (400 INVITE_INVALID)', async () => {
    const res = await request(app).post('/api/v1/households/join').set(auth(other)).send({ code: 'ABCDEFGHJKMN' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVITE_INVALID');
  });

  it('거부된 사용자는 여전히 가족이 없어요', async () => {
    const me = await request(app).get('/api/v1/me').set(auth(other));
    expect(me.body.household).toBeNull();
  });

  it('이미 가족이 있는 사용자는 다른 코드로도 합류할 수 없어요 (409)', async () => {
    const issued = await request(app).post('/api/v1/invites').set(auth(admin)).send({});
    const res = await request(app).post('/api/v1/households/join').set(auth(joiner)).send({ code: issued.body.code });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_IN_HOUSEHOLD');
  });
});

describe('입력 검증 (zod)', () => {
  it.each([
    ['이름 없음', {}],
    ['빈 이름', { name: '   ' }],
    ['50자 초과', { name: '가'.repeat(51) }],
    ['문자열이 아님', { name: 123 }],
    ['모르는 필드', { name: '집', role: 'admin' }],
  ])('가족 만들기: %s → 400', async (_label, body) => {
    const res = await request(app).post('/api/v1/households').set(auth(other)).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    ['코드 없음', {}],
    ['빈 코드', { code: '' }],
    ['너무 긴 코드', { code: 'A'.repeat(65) }],
  ])('합류: %s → 400', async (_label, body) => {
    const res = await request(app).post('/api/v1/households/join').set(auth(other)).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('초대 발급에 모르는 필드를 넣으면 400', async () => {
    const res = await request(app).post('/api/v1/invites').set(auth(admin)).send({ household_id: 'x' });
    expect(res.status).toBe(400);
  });
});
