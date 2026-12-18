import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createAdminService } from '../src/services/admin.js';
import {
  cleanupUsers,
  closeTestDb,
  createTestUser,
  directClient,
  testDb,
  uploadToSignedUrl,
  type TestUser,
} from './helpers/supabase.js';

// WU-08 계정 탈퇴·가족 삭제 테스트 (TS §6.5, CL S-103~S-106)
// 가족 C: adminC → p1 → p2 순서로 합류. 탈퇴 흐름(관리자 이전 → 보호자 탈퇴 → 마지막 관리자 탈퇴 = 가족 삭제)
// 가족 D: adminD + parentD. 가족 삭제 흐름. 가족 E: adminE(다른 가족 관리자)

const app = createApp();
const created: TestUser[] = [];
let adminC: TestUser, p1: TestUser, p2: TestUser;
let adminD: TestUser, parentD: TestUser, adminE: TestUser;
let householdC: string, householdD: string, householdE: string;

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const api = (p: string) => `/api/v1${p}`;
const LEAVE = { confirm: '탈퇴합니다' };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9]);

async function makeHousehold(admin: TestUser, name: string) {
  const res = await request(app).post(api('/households')).set(auth(admin)).send({ name });
  expect(res.status).toBe(201);
  return res.body.household.id as string;
}

async function join(admin: TestUser, user: TestUser) {
  const invite = await request(app).post(api('/invites')).set(auth(admin)).send({});
  expect((await request(app).post(api('/households/join')).set(auth(user)).send({ code: invite.body.code })).status).toBe(200);
}

async function addPhoto(user: TestUser) {
  const issued = await request(app).post(api('/photos/upload-url')).set(auth(user)).send({ content_type: 'image/png' });
  expect(issued.status).toBe(201);
  const { storage_path, token } = issued.body.upload;
  expect((await uploadToSignedUrl(storage_path, token, PNG, 'image/png')).error).toBeNull();
  expect((await request(app).post(api('/photos')).set(auth(user)).send({ storage_path, width: 2, height: 2 })).status).toBe(201);
}

// 가족 데이터를 골고루 만들어요 (구성원·초대·기능 테이블·사진).
async function fillHousehold(admin: TestUser, other: TestUser) {
  const child = (await request(app).post(api('/members')).set(auth(admin)).send({ display_name: '아이' })).body.member.id;
  const send = async (p: string, body: object, user = admin) => {
    const res = await request(app).post(api(p)).set(auth(user)).send(body);
    expect(res.status, p).toBe(201);
    return res.body;
  };
  await send('/events', { title: '소풍', starts_at: '2026-12-20T09:00:00+09:00', ends_at: '2026-12-20T12:00:00+09:00' });
  await send('/timetable', { member_id: child, weekday: 1, period: 1, subject: '국어' });
  await send('/supplies', { member_id: child, weekday: 2, item: '리코더' });
  await send('/academies', { member_id: child, name: '피아노', weekday: 3, start_time: '15:00', end_time: '16:00' });
  const chore = await send('/chores', { member_id: child, title: '양치', points: 1, weekdays: [1, 2, 3] });
  expect((await request(app).post(api(`/chores/${chore.chore.id}/complete?date=2026-12-18`)).set(auth(other))).status).toBe(201);
  expect((await request(app).put(api('/meals/2026-12-18')).set(auth(admin)).send({ dinner_menu: '카레' })).status).toBe(201);
  await send('/lists', { list_type: 'shopping', title: '우유' });
  await send('/memos', { content: '안녕' }, other);
  await send('/anniversaries', { title: '결혼기념일', date: '2020-05-01' });
  const me = (await request(app).get(api('/me')).set(auth(admin))).body.member.id;
  await send('/calendar-feeds', {
    member_id: me,
    label: '회사',
    ical_url: 'https://calendar.google.com/calendar/ical/dad.test%40gmail.com/private-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/basic.ics',
  });
  expect((await request(app).post(api('/invites')).set(auth(admin)).send({})).status).toBe(201);
  await addPhoto(admin);
  await addPhoto(other);
}

// public 스키마에서 household_id(또는 households.id)를 가진 모든 표의 그 가족 행 수
async function householdRowCounts(householdId: string) {
  const db = testDb();
  const { rows: tables } = await db.query<{ table_name: string }>(
    `select table_name from information_schema.columns
     where table_schema = 'public' and column_name = 'household_id' order by table_name`,
  );
  const counts: Record<string, number> = {};
  for (const { table_name } of tables) {
    const { rows } = await db.query(`select count(*)::int as n from public.${table_name} where household_id = $1`, [householdId]);
    counts[table_name] = rows[0].n;
  }
  const { rows } = await db.query('select count(*)::int as n from public.households where id = $1', [householdId]);
  counts.households = rows[0].n;
  return counts;
}

async function storageCount(householdId: string) {
  const { rows } = await testDb().query(
    `select count(*)::int as n from storage.objects where bucket_id = 'family-photos' and name like $1`,
    [`${householdId}/%`],
  );
  return rows[0].n as number;
}

async function authUserExists(id: string) {
  const { rows } = await testDb().query('select 1 from auth.users where id = $1', [id]);
  return rows.length > 0;
}

async function memberRole(userId: string): Promise<string | null> {
  const { rows } = await testDb().query('select role from public.household_members where user_id = $1', [userId]);
  return rows[0]?.role ?? null;
}

beforeAll(async () => {
  adminC = await createTestUser('adm-c');
  p1 = await createTestUser('adm-p1');
  p2 = await createTestUser('adm-p2');
  adminD = await createTestUser('adm-d');
  parentD = await createTestUser('adm-pd');
  adminE = await createTestUser('adm-e');
  created.push(adminC, p1, p2, adminD, parentD, adminE);

  householdC = await makeHousehold(adminC, 'C 가족');
  await join(adminC, p1);
  await join(adminC, p2);
  householdD = await makeHousehold(adminD, 'D 가족');
  await join(adminD, parentD);
  householdE = await makeHousehold(adminE, 'E 가족');
});

afterAll(async () => {
  await cleanupUsers(created);
  await closeTestDb();
});

describe('계정 탈퇴 (DELETE /me)', () => {
  it('확인 문구가 없거나 틀리면 400, 아무것도 지워지지 않아요', async () => {
    for (const body of [{}, { confirm: '탈퇴' }, { confirm: ' 탈퇴합니다 ' }, { ...LEAVE, user_id: p1.id }]) {
      const res = await request(app).delete(api('/me')).set(auth(p2)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await authUserExists(p2.id)).toBe(true);
    expect(await memberRole(p2.id)).toBe('parent');
  });

  it('토큰 없이 → 401', async () => {
    expect((await request(app).delete(api('/me')).send(LEAVE)).status).toBe(401);
  });

  it('관리자 탈퇴 (다른 부모 있음) → 가장 먼저 합류한 부모(p1)에게 관리자 이전 (F-37)', async () => {
    await request(app).post(api('/memos')).set(auth(adminC)).send({ content: '관리자가 쓴 메모' });
    const res = await request(app).delete(api('/me')).set(auth(adminC)).send(LEAVE);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true, household: 'transferred' });

    expect(await authUserExists(adminC.id)).toBe(false);
    expect(await memberRole(adminC.id)).toBeNull();
    expect(await memberRole(p1.id)).toBe('admin');
    expect(await memberRole(p2.id)).toBe('parent');

    // 가족 데이터는 남고, 작성자는 "탈퇴한 구성원"(null)
    const memos = await request(app).get(api('/memos')).set(auth(p1));
    expect(memos.body.memos).toHaveLength(1);
    expect(memos.body.memos[0].author_member_id).toBeNull();
    // 새 관리자는 관리자 일을 할 수 있어요.
    expect((await request(app).post(api('/invites')).set(auth(p1)).send({})).status).toBe(201);
  });

  it('탈퇴한 사용자의 이전 토큰은 거부돼요 (S-103)', async () => {
    const res = await request(app).get(api('/me')).set(auth(adminC));
    expect(res.status).toBe(401);
    // 백엔드를 거치지 않고 직접 불러도 가족 데이터는 보이지 않아요.
    const direct = directClient(adminC);
    expect((await direct.from('household_members').select('id')).data ?? []).toEqual([]);
    expect((await direct.from('memos').select('id')).data ?? []).toEqual([]);
  });

  it('보호자 탈퇴 → 계정·구성원 행만 없어지고 가족은 그대로 (F-36)', async () => {
    const res = await request(app).delete(api('/me')).set(auth(p2)).send(LEAVE);
    expect(res.status).toBe(200);
    expect(res.body.household).toBe('left');
    expect(await authUserExists(p2.id)).toBe(false);
    expect(await memberRole(p2.id)).toBeNull();
    expect((await householdRowCounts(householdC)).households).toBe(1);
    expect((await request(app).get(api('/me')).set(auth(p2))).status).toBe(401);
  });

  it('마지막 부모(관리자)가 탈퇴하면 가족 전체가 삭제돼요', async () => {
    await addPhoto(p1);
    await request(app).post(api('/members')).set(auth(p1)).send({ display_name: 'C 아이' });
    expect(await storageCount(householdC)).toBe(1);

    const res = await request(app).delete(api('/me')).set(auth(p1)).send(LEAVE);
    expect(res.status).toBe(200);
    expect(res.body.household).toBe('household_deleted');
    expect(await authUserExists(p1.id)).toBe(false);
    const counts = await householdRowCounts(householdC);
    expect(Object.values(counts).every((n) => n === 0), JSON.stringify(counts)).toBe(true);
    expect(await storageCount(householdC)).toBe(0);
  });

  it('가족 없는 사용자도 탈퇴할 수 있어요', async () => {
    const solo = await createTestUser('adm-solo');
    created.push(solo);
    const res = await request(app).delete(api('/me')).set(auth(solo)).send(LEAVE);
    expect(res.status).toBe(200);
    expect(res.body.household).toBe('none');
    expect(await authUserExists(solo.id)).toBe(false);
  });
});

describe('가족 삭제 (DELETE /household)', () => {
  beforeAll(async () => {
    await fillHousehold(adminD, parentD);
    expect(await storageCount(householdD)).toBe(2);
  });

  it('보호자는 삭제할 수 없어요 (403)', async () => {
    const res = await request(app).delete(api('/household')).set(auth(parentD)).send({ name: 'D 가족' });
    expect(res.status).toBe(403);
    expect((await householdRowCounts(householdD)).households).toBe(1);
  });

  it('가족 이름이 틀리거나 없으면 400', async () => {
    for (const body of [{}, { name: 'D가족' }, { name: 'd 가족' }, { name: 'D 가족', household_id: householdE }]) {
      const res = await request(app).delete(api('/household')).set(auth(adminD)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const wrong = await request(app).delete(api('/household')).set(auth(adminD)).send({ name: 'E 가족' });
    expect(wrong.body.error.code).toBe('CONFIRMATION_MISMATCH');
    expect((await householdRowCounts(householdD)).households).toBe(1);
  });

  it('다른 가족 관리자는 D 가족을 지울 수 없어요 (자기 가족만 대상, 이름 불일치 400)', async () => {
    const res = await request(app).delete(api('/household')).set(auth(adminE)).send({ name: 'D 가족' });
    expect(res.status).toBe(400);
    expect((await householdRowCounts(householdD)).households).toBe(1);
    expect((await householdRowCounts(householdE)).households).toBe(1);
  });

  it('공개 키 + 사용자 토큰으로 직접 가족 행을 지울 수 없어요', async () => {
    const { data } = await directClient(adminD).from('households').delete().eq('id', householdD).select('id');
    expect(data ?? []).toEqual([]);
    expect((await householdRowCounts(householdD)).households).toBe(1);
  });

  it('관리자가 이름을 맞게 입력하면 모든 행과 사진 파일이 0개가 돼요 (F-38, S-104)', async () => {
    const before = await householdRowCounts(householdD);
    expect(before.photos).toBe(2);
    expect(before.memos).toBe(1);
    expect(before.calendar_feeds).toBe(1);
    expect(before.household_invites).toBeGreaterThan(0);

    const res = await request(app).delete(api('/household')).set(auth(adminD)).send({ name: ' D 가족 ' });
    expect(res.status).toBe(204);

    const after = await householdRowCounts(householdD);
    expect(Object.values(after).every((n) => n === 0), JSON.stringify(after)).toBe(true);
    expect(await storageCount(householdD)).toBe(0);

    // 계정은 남고 가족 없는 상태 → 온보딩
    for (const u of [adminD, parentD]) {
      const me = await request(app).get(api('/me')).set(auth(u));
      expect(me.status).toBe(200);
      expect(me.body.household).toBeNull();
      expect(await authUserExists(u.id)).toBe(true);
    }
    // 다른 가족은 그대로
    expect((await householdRowCounts(householdE)).households).toBe(1);
  });

  it('다시 실행해도 안전해요 (같은 가족 id로 서비스 재실행)', async () => {
    const admin = createAdminService(process.env.SUPABASE_URL!);
    await expect(admin.deleteHousehold(householdD)).resolves.toBeUndefined();
  });

  it('가족이 없는 사용자가 삭제하면 403 NO_HOUSEHOLD', async () => {
    const res = await request(app).delete(api('/household')).set(auth(adminD)).send({ name: 'D 가족' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NO_HOUSEHOLD');
  });
});

describe('secret 키가 없는 서버', () => {
  it('탈퇴·가족 삭제를 시작하지 않고 503', async () => {
    const noAdmin = createApp(undefined, undefined, createAdminService(process.env.SUPABASE_URL!, ''));
    const res = await request(noAdmin).delete(api('/household')).set(auth(adminE)).send({ name: 'E 가족' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('ADMIN_UNAVAILABLE');
    expect((await request(noAdmin).delete(api('/me')).set(auth(adminE)).send(LEAVE)).status).toBe(503);
    expect(await authUserExists(adminE.id)).toBe(true);
  });
});

describe('secret 키 사용 범위 (S-106)', () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      if (name === 'node_modules' || name === 'dist') return [];
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : /\.(ts|tsx|js|mjs)$/.test(name) ? [full] : [];
    });
  const PATTERN = /SECRET_KEY|service_role|sb_secret_/;
  // 주석은 빼고 코드만 봐요 (설명 주석에 변수 이름이 나올 수 있어서).
  const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');

  it('백엔드 src에서 secret 키를 쓰는 파일은 services/admin.ts 하나뿐', () => {
    const hits = walk(path.join(root, 'back', 'src'))
      .filter((f) => PATTERN.test(code(f)))
      .map((f) => path.relative(root, f).replaceAll('\\', '/'));
    expect(hits).toEqual(['back/src/services/admin.ts']);
  });

  it('프론트엔드에는 secret 키가 없어요', () => {
    let files: string[] = [];
    try {
      files = walk(path.join(root, 'front', 'src'));
    } catch {
      files = [];
    }
    expect(files.filter((f) => PATTERN.test(code(f)))).toEqual([]);
  });
});
