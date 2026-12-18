import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { cleanupUsers, closeTestDb, createTestUser, type TestUser } from './helpers/supabase.js';

// WU-05 기능 CRUD API 테스트
// 가족 A: adminA(관리자) + parentA(초대로 합류한 보호자) + 아이 childA
// 가족 B: adminB(관리자) + 아이 childB → A의 리소스에 접근하면 404여야 해요.

const app = createApp();
const created: TestUser[] = [];
let adminA: TestUser;
let parentA: TestUser;
let adminB: TestUser;
let childA: string;
let childB: string;
let adminAMember: string;
let parentAMember: string;

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const api = (path: string) => `/api/v1${path}`;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const TODAY = ymd(new Date());
const TOMORROW = ymd(new Date(Date.now() + 86_400_000));

beforeAll(async () => {
  adminA = await createTestUser('crud-a');
  parentA = await createTestUser('crud-p');
  adminB = await createTestUser('crud-b');
  created.push(adminA, parentA, adminB);

  expect((await request(app).post(api('/households')).set(auth(adminA)).send({ name: 'A 가족' })).status).toBe(201);
  const invite = await request(app).post(api('/invites')).set(auth(adminA)).send({});
  expect((await request(app).post(api('/households/join')).set(auth(parentA)).send({ code: invite.body.code })).status).toBe(200);

  adminAMember = (await request(app).get(api('/me')).set(auth(adminA))).body.member.id;
  parentAMember = (await request(app).get(api('/me')).set(auth(parentA))).body.member.id;
});

afterAll(async () => {
  await cleanupUsers(created);
  await closeTestDb();
});

describe('가족이 없으면', () => {
  it.each(['/events', '/members', '/household', '/chores', '/meals'])('%s → 403 NO_HOUSEHOLD', async (path) => {
    const res = await request(app).get(api(path)).set(auth(adminB));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NO_HOUSEHOLD');
  });

  it('B 가족을 만들어요', async () => {
    expect((await request(app).post(api('/households')).set(auth(adminB)).send({ name: 'B 가족' })).status).toBe(201);
  });
});

describe('members (구성원)', () => {
  it('관리자는 아이 프로필을 추가해요 (201, role=child)', async () => {
    const res = await request(app)
      .post(api('/members'))
      .set(auth(adminA))
      .send({ display_name: ' 첫째 ', color: '#FF8800', neis_office_code: 'B10', neis_school_code: '7010001', school_name: '테스트초' });
    expect(res.status).toBe(201);
    expect(res.body.member).toMatchObject({ display_name: '첫째', role: 'child', school_name: '테스트초' });
    expect(res.body.member).not.toHaveProperty('user_id');
    childA = res.body.member.id;

    const b = await request(app).post(api('/members')).set(auth(adminB)).send({ display_name: 'B 아이' });
    expect(b.status).toBe(201);
    childB = b.body.member.id;
  });

  it('보호자는 아이를 추가할 수 없어요 (403)', async () => {
    const res = await request(app).post(api('/members')).set(auth(parentA)).send({ display_name: '몰래' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('목록·하나 조회: 우리 가족 3명만', async () => {
    const list = await request(app).get(api('/members')).set(auth(parentA));
    expect(list.status).toBe(200);
    expect(list.body.members.map((m: { id: string }) => m.id).sort()).toEqual([adminAMember, parentAMember, childA].sort());

    const one = await request(app).get(api(`/members/${childA}`)).set(auth(parentA));
    expect(one.status).toBe(200);
    expect(one.body.member.id).toBe(childA);
  });

  it('관리자는 아이 정보를, 보호자는 자기 정보만 수정해요', async () => {
    const a = await request(app).patch(api(`/members/${childA}`)).set(auth(adminA)).send({ display_name: '큰애', school_name: null });
    expect(a.status).toBe(200);
    expect(a.body.member).toMatchObject({ display_name: '큰애', school_name: null });

    const self = await request(app).patch(api(`/members/${parentAMember}`)).set(auth(parentA)).send({ color: '#00AA00' });
    expect(self.status).toBe(200);
    expect(self.body.member.color).toBe('#00AA00');

    const other = await request(app).patch(api(`/members/${childA}`)).set(auth(parentA)).send({ display_name: '바꿈' });
    expect(other.status).toBe(403);
  });

  it('아이가 아닌 구성원에 학교 정보 → 400', async () => {
    const res = await request(app).patch(api(`/members/${parentAMember}`)).set(auth(parentA)).send({ school_name: '어른학교' });
    expect(res.status).toBe(400);
  });

  it.each([
    ['역할 변경 시도', { role: 'admin' }],
    ['가족 변경 시도', { household_id: '00000000-0000-4000-8000-000000000000' }],
    ['잘못된 색', { color: 'red' }],
    ['빈 이름', { display_name: '  ' }],
    ['빈 본문', {}],
  ])('구성원 수정 %s → 400', async (_l, body) => {
    const res = await request(app).patch(api(`/members/${childA}`)).set(auth(adminA)).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('관리자는 자기 자신을 삭제할 수 없어요 (400)', async () => {
    const res = await request(app).delete(api(`/members/${adminAMember}`)).set(auth(adminA));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CANNOT_REMOVE_SELF');
  });

  it('보호자는 구성원을 삭제할 수 없어요 (403)', async () => {
    expect((await request(app).delete(api(`/members/${childA}`)).set(auth(parentA))).status).toBe(403);
  });

  it('다른 가족 구성원은 조회·수정·삭제 모두 404', async () => {
    expect((await request(app).get(api(`/members/${childB}`)).set(auth(adminA))).status).toBe(404);
    expect((await request(app).patch(api(`/members/${childB}`)).set(auth(adminA)).send({ display_name: 'x' })).status).toBe(404);
    expect((await request(app).delete(api(`/members/${childB}`)).set(auth(adminA))).status).toBe(404);
  });

  it('추가했다 삭제한 아이 (204 → 다시 조회 404)', async () => {
    const tmp = await request(app).post(api('/members')).set(auth(adminA)).send({ display_name: '임시' });
    expect((await request(app).delete(api(`/members/${tmp.body.member.id}`)).set(auth(adminA))).status).toBe(204);
    expect((await request(app).get(api(`/members/${tmp.body.member.id}`)).set(auth(adminA))).status).toBe(404);
  });
});

describe('household (가족 설정)', () => {
  it('누구나 조회, 관리자만 변경', async () => {
    const get = await request(app).get(api('/household')).set(auth(parentA));
    expect(get.status).toBe(200);
    expect(get.body.household).toMatchObject({ name: 'A 가족', timezone: 'Asia/Seoul', slideshow_idle_minutes: 5 });

    const patch = await request(app)
      .patch(api('/household'))
      .set(auth(adminA))
      .send({
        region_name: '서울 강남구',
        latitude: 37.5,
        longitude: 127.04,
        recycling_weekdays: [2, 5],
        slideshow_idle_minutes: 10,
        slideshow_night_start: '22:00',
        slideshow_night_end: '07:00',
      });
    expect(patch.status).toBe(200);
    expect(patch.body.household).toMatchObject({
      region_name: '서울 강남구',
      recycling_weekdays: [2, 5],
      slideshow_idle_minutes: 10,
      slideshow_night_start: '22:00:00',
    });

    const parent = await request(app).patch(api('/household')).set(auth(parentA)).send({ name: '바꿈' });
    expect(parent.status).toBe(403);
  });

  it.each([
    ['요일 범위 밖', { recycling_weekdays: [8] }],
    ['요일 중복', { recycling_weekdays: [1, 1] }],
    ['없는 시간대', { timezone: 'Mars/Olympus' }],
    ['위도 범위 밖', { latitude: 91 }],
    ['슬라이드쇼 0분', { slideshow_idle_minutes: 0 }],
    ['잘못된 시간', { slideshow_night_start: '25:00' }],
    ['모르는 필드', { id: '00000000-0000-4000-8000-000000000000' }],
    ['빈 본문', {}],
  ])('설정 변경 %s → 400', async (_l, body) => {
    const res = await request(app).patch(api('/household')).set(auth(adminA)).send(body);
    expect(res.status).toBe(400);
  });

  it('B 가족 설정은 A가 바꾸지 못해요 (자기 가족만 보임)', async () => {
    const b = await request(app).get(api('/household')).set(auth(adminB));
    expect(b.body.household.name).toBe('B 가족');
    expect(b.body.household.region_name).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 공통 CRUD 리소스: 표 하나로 같은 시나리오를 돌려요
// ---------------------------------------------------------------------------
type Resource = {
  path: string;
  one: string;
  many: string;
  create: () => Record<string, unknown>;
  expectCreated: () => Record<string, unknown>;
  update: Record<string, unknown>;
  invalidCreate: [string, () => Record<string, unknown>][];
  /** 다른 가족 구성원을 가리키는 본문 (있으면 400 INVALID_REFERENCE 확인) */
  foreignMember?: () => Record<string, unknown>;
};

const resources: Resource[] = [
  {
    path: '/events',
    one: 'event',
    many: 'events',
    create: () => ({ member_id: childA, title: '학예회', starts_at: '2026-12-24T10:00:00+09:00', ends_at: '2026-12-24T12:00:00+09:00' }),
    expectCreated: () => ({ member_id: childA, title: '학예회', all_day: false }),
    update: { member_id: null, title: '가족 학예회', all_day: true },
    invalidCreate: [
      ['제목 없음', () => ({ starts_at: '2026-12-24T10:00:00+09:00', ends_at: '2026-12-24T12:00:00+09:00' })],
      ['끝이 시작보다 빠름', () => ({ title: 'x', starts_at: '2026-12-24T10:00:00+09:00', ends_at: '2026-12-24T09:00:00+09:00' })],
      ['시간대 없는 시각', () => ({ title: 'x', starts_at: '2026-12-24 10:00', ends_at: '2026-12-24 12:00' })],
      ['제목 101자', () => ({ title: '가'.repeat(101), starts_at: '2026-12-24T10:00:00Z', ends_at: '2026-12-24T12:00:00Z' })],
      ['household_id 지정', () => ({ household_id: childB, title: 'x', starts_at: '2026-12-24T10:00:00Z', ends_at: '2026-12-24T12:00:00Z' })],
    ],
    foreignMember: () => ({ member_id: childB, title: 'x', starts_at: '2026-12-24T10:00:00Z', ends_at: '2026-12-24T12:00:00Z' }),
  },
  {
    path: '/timetable',
    one: 'entry',
    many: 'entries',
    create: () => ({ member_id: childA, weekday: 1, period: 1, subject: '국어' }),
    expectCreated: () => ({ member_id: childA, weekday: 1, period: 1, subject: '국어' }),
    update: { subject: '수학', period: 2 },
    invalidCreate: [
      ['요일 0', () => ({ member_id: childA, weekday: 0, period: 1, subject: '국어' })],
      ['교시 11', () => ({ member_id: childA, weekday: 1, period: 11, subject: '국어' })],
      ['과목 31자', () => ({ member_id: childA, weekday: 1, period: 1, subject: '가'.repeat(31) })],
      ['구성원 없음', () => ({ weekday: 1, period: 1, subject: '국어' })],
    ],
    foreignMember: () => ({ member_id: childB, weekday: 1, period: 1, subject: '국어' }),
  },
  {
    path: '/supplies',
    one: 'supply',
    many: 'supplies',
    create: () => ({ member_id: childA, weekday: 3, item: '체육복' }),
    expectCreated: () => ({ member_id: childA, weekday: 3, date: null, item: '체육복' }),
    update: { weekday: null, date: '2026-12-24', item: '리코더' },
    invalidCreate: [
      ['요일·날짜 둘 다', () => ({ member_id: childA, weekday: 3, date: '2026-12-24', item: 'x' })],
      ['요일·날짜 둘 다 없음', () => ({ member_id: childA, item: 'x' })],
      ['없는 날짜', () => ({ member_id: childA, date: '2026-02-30', item: 'x' })],
    ],
    foreignMember: () => ({ member_id: childB, weekday: 1, item: 'x' }),
  },
  {
    path: '/academies',
    one: 'academy',
    many: 'academies',
    create: () => ({ member_id: childA, name: '피아노', weekday: 2, start_time: '15:00', end_time: '16:00' }),
    expectCreated: () => ({ member_id: childA, name: '피아노', weekday: 2, start_time: '15:00:00', end_time: '16:00:00' }),
    update: { name: '태권도', start_time: '17:00', end_time: '18:30' },
    invalidCreate: [
      ['끝이 시작보다 빠름', () => ({ member_id: childA, name: 'x', weekday: 2, start_time: '16:00', end_time: '15:00' })],
      ['잘못된 시간', () => ({ member_id: childA, name: 'x', weekday: 2, start_time: '24:30', end_time: '25:00' })],
      ['이름 51자', () => ({ member_id: childA, name: '가'.repeat(51), weekday: 2, start_time: '15:00', end_time: '16:00' })],
    ],
    foreignMember: () => ({ member_id: childB, name: 'x', weekday: 2, start_time: '15:00', end_time: '16:00' }),
  },
  {
    path: '/chores',
    one: 'chore',
    many: 'chores',
    create: () => ({ member_id: childA, title: '양치하기' }),
    expectCreated: () => ({ member_id: childA, title: '양치하기', points: 1, weekdays: [1, 2, 3, 4, 5, 6, 7], active: true }),
    update: { title: '이 닦기', points: 5, weekdays: [1, 3, 5], active: false },
    invalidCreate: [
      ['포인트 101', () => ({ member_id: childA, title: 'x', points: 101 })],
      ['포인트 음수', () => ({ member_id: childA, title: 'x', points: -1 })],
      ['요일 없음', () => ({ member_id: childA, title: 'x', weekdays: [] })],
      ['요일 중복', () => ({ member_id: childA, title: 'x', weekdays: [1, 1] })],
      ['포인트가 문자열', () => ({ member_id: childA, title: 'x', points: '3' })],
    ],
    foreignMember: () => ({ member_id: childB, title: 'x' }),
  },
  {
    path: '/lists',
    one: 'item',
    many: 'items',
    create: () => ({ list_type: 'shopping', title: '우유' }),
    expectCreated: () => ({ list_type: 'shopping', title: '우유', done: false }),
    update: { done: true },
    invalidCreate: [
      ['없는 목록 종류', () => ({ list_type: 'wish', title: '우유' })],
      ['제목 없음', () => ({ list_type: 'todo' })],
    ],
  },
  {
    path: '/memos',
    one: 'memo',
    many: 'memos',
    create: () => ({ content: '오늘 저녁은 외식!' }),
    expectCreated: () => ({ content: '오늘 저녁은 외식!', author_member_id: adminAMember }),
    update: { content: '외식 취소' },
    invalidCreate: [
      ['메모 501자', () => ({ content: '가'.repeat(501) })],
      ['작성자 위조', () => ({ content: 'x', author_member_id: parentAMember })],
    ],
  },
  {
    path: '/anniversaries',
    one: 'anniversary',
    many: 'anniversaries',
    create: () => ({ title: '결혼기념일', date: '2015-05-20' }),
    expectCreated: () => ({ title: '결혼기념일', date: '2015-05-20', repeats_yearly: true }),
    update: { title: '첫째 생일', date: '2019-03-03' },
    invalidCreate: [
      ['날짜 형식', () => ({ title: 'x', date: '20150520' })],
      ['제목 51자', () => ({ title: '가'.repeat(51), date: '2015-05-20' })],
    ],
  },
];

describe.each(resources)('$path CRUD', (r) => {
  let id: string;

  it('추가 201 → 목록·하나 조회', async () => {
    const res = await request(app).post(api(r.path)).set(auth(adminA)).send(r.create());
    expect(res.status).toBe(201);
    expect(res.body[r.one]).toMatchObject(r.expectCreated());
    id = res.body[r.one].id;

    // 같은 가족 보호자도 봐요
    const list = await request(app).get(api(r.path)).set(auth(parentA));
    expect(list.status).toBe(200);
    expect(list.body[r.many].map((x: { id: string }) => x.id)).toContain(id);

    const one = await request(app).get(api(`${r.path}/${id}`)).set(auth(parentA));
    expect(one.status).toBe(200);
    expect(one.body[r.one].id).toBe(id);
  });

  it('보호자가 수정 200', async () => {
    const res = await request(app).patch(api(`${r.path}/${id}`)).set(auth(parentA)).send(r.update);
    expect(res.status).toBe(200);
    expect(res.body[r.one]).toMatchObject(r.update.start_time ? { name: '태권도', start_time: '17:00:00' } : r.update);
  });

  it.each(r.invalidCreate)('잘못된 입력(%s) → 400', async (_l, body) => {
    const res = await request(app).post(api(r.path)).set(auth(adminA)).send(body());
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('빈 수정·모르는 필드·잘못된 id → 400', async () => {
    expect((await request(app).patch(api(`${r.path}/${id}`)).set(auth(adminA)).send({})).status).toBe(400);
    expect((await request(app).patch(api(`${r.path}/${id}`)).set(auth(adminA)).send({ household_id: id })).status).toBe(400);
    expect((await request(app).get(api(`${r.path}/not-a-uuid`)).set(auth(adminA))).status).toBe(400);
  });

  it('다른 가족은 조회·수정·삭제 모두 404, 목록에도 없어요', async () => {
    expect((await request(app).get(api(`${r.path}/${id}`)).set(auth(adminB))).status).toBe(404);
    expect((await request(app).patch(api(`${r.path}/${id}`)).set(auth(adminB)).send(r.update)).status).toBe(404);
    expect((await request(app).delete(api(`${r.path}/${id}`)).set(auth(adminB))).status).toBe(404);
    const list = await request(app).get(api(r.path)).set(auth(adminB));
    expect(list.status).toBe(200);
    expect(list.body[r.many].map((x: { id: string }) => x.id)).not.toContain(id);
    // 여전히 남아 있어요
    expect((await request(app).get(api(`${r.path}/${id}`)).set(auth(adminA))).status).toBe(200);
  });

  it.runIf(!!r.foreignMember)('다른 가족 구성원을 가리키면 400 INVALID_REFERENCE', async () => {
    const res = await request(app).post(api(r.path)).set(auth(adminA)).send(r.foreignMember!());
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_REFERENCE');
  });

  it('삭제 204 → 다시 조회·삭제 404', async () => {
    expect((await request(app).delete(api(`${r.path}/${id}`)).set(auth(parentA))).status).toBe(204);
    expect((await request(app).get(api(`${r.path}/${id}`)).set(auth(adminA))).status).toBe(404);
    expect((await request(app).delete(api(`${r.path}/${id}`)).set(auth(adminA))).status).toBe(404);
  });
});

describe('목록 조건', () => {
  it('일정: from·to 기간과 겹치는 것만', async () => {
    const mk = (title: string, s: string, e: string) =>
      request(app).post(api('/events')).set(auth(adminA)).send({ title, starts_at: s, ends_at: e });
    await mk('지난주', '2026-12-01T10:00:00+09:00', '2026-12-01T11:00:00+09:00');
    await mk('이번주', '2026-12-16T10:00:00+09:00', '2026-12-16T11:00:00+09:00');
    const res = await request(app)
      .get(api('/events'))
      .query({ from: '2026-12-14T00:00:00+09:00', to: '2026-12-21T00:00:00+09:00' })
      .set(auth(adminA));
    expect(res.status).toBe(200);
    expect(res.body.events.map((e: { title: string }) => e.title)).toEqual(['이번주']);
  });

  it('목록: list_type으로 거르기, 잘못된 조건은 400', async () => {
    await request(app).post(api('/lists')).set(auth(adminA)).send({ list_type: 'todo', title: '세탁소' });
    const res = await request(app).get(api('/lists')).query({ list_type: 'todo' }).set(auth(adminA));
    expect(res.body.items.every((i: { list_type: string }) => i.list_type === 'todo')).toBe(true);
    expect((await request(app).get(api('/lists')).query({ list_type: 'wish' }).set(auth(adminA))).status).toBe(400);
    expect((await request(app).get(api('/timetable')).query({ weekday: '9' }).set(auth(adminA))).status).toBe(400);
  });

  it('시간표: 같은 요일·교시 중복은 409', async () => {
    const body = { member_id: childA, weekday: 5, period: 3, subject: '과학' };
    expect((await request(app).post(api('/timetable')).set(auth(adminA)).send(body)).status).toBe(201);
    const dup = await request(app).post(api('/timetable')).set(auth(adminA)).send(body);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CONFLICT');
  });
});

describe('meals (저녁 메뉴)', () => {
  it('PUT으로 처음 입력 201, 다시 PUT 하면 수정 200', async () => {
    const first = await request(app).put(api('/meals/2026-12-24')).set(auth(parentA)).send({ dinner_menu: '김치찌개' });
    expect(first.status).toBe(201);
    expect(first.body.meal).toMatchObject({ date: '2026-12-24', dinner_menu: '김치찌개' });

    const second = await request(app).put(api('/meals/2026-12-24')).set(auth(adminA)).send({ dinner_menu: '된장찌개' });
    expect(second.status).toBe(200);
    expect(second.body.meal).toMatchObject({ id: first.body.meal.id, dinner_menu: '된장찌개' });
  });

  it('기간 목록 조회, 다른 가족에게는 안 보여요', async () => {
    const res = await request(app).get(api('/meals')).query({ from: '2026-12-20', to: '2026-12-31' }).set(auth(adminA));
    expect(res.body.meals).toHaveLength(1);
    const b = await request(app).get(api('/meals')).set(auth(adminB));
    expect(b.body.meals).toHaveLength(0);
  });

  it('같은 날짜라도 B 가족은 자기 메뉴를 따로 가져요', async () => {
    const b = await request(app).put(api('/meals/2026-12-24')).set(auth(adminB)).send({ dinner_menu: '피자' });
    expect(b.status).toBe(201);
    const a = await request(app).get(api('/meals')).set(auth(adminA));
    expect(a.body.meals[0].dinner_menu).toBe('된장찌개');
  });

  it.each([
    ['없는 날짜', '/meals/2026-02-30', { dinner_menu: 'x' }],
    ['날짜 형식', '/meals/today', { dinner_menu: 'x' }],
    ['빈 메뉴', '/meals/2026-12-25', { dinner_menu: '  ' }],
    ['201자', '/meals/2026-12-25', { dinner_menu: '가'.repeat(201) }],
    ['모르는 필드', '/meals/2026-12-25', { dinner_menu: 'x', household_id: 'x' }],
  ])('잘못된 입력(%s) → 400', async (_l, path, body) => {
    expect((await request(app).put(api(path)).set(auth(adminA)).send(body)).status).toBe(400);
  });

  it('삭제 204 → 다시 삭제 404', async () => {
    expect((await request(app).delete(api('/meals/2026-12-24')).set(auth(adminA))).status).toBe(204);
    expect((await request(app).delete(api('/meals/2026-12-24')).set(auth(adminA))).status).toBe(404);
    // B 가족 메뉴는 그대로
    expect((await request(app).get(api('/meals')).set(auth(adminB))).body.meals).toHaveLength(1);
  });
});

describe('chores 체크·취소와 포인트', () => {
  let brush: string; // 3점
  let tidy: string; // 2점

  beforeAll(async () => {
    brush = (await request(app).post(api('/chores')).set(auth(adminA)).send({ member_id: childA, title: '양치', points: 3 })).body.chore.id;
    tidy = (await request(app).post(api('/chores')).set(auth(adminA)).send({ member_id: childA, title: '정리', points: 2 })).body.chore.id;
  });

  const check = (u: TestUser, id: string, date: string) =>
    request(app).post(api(`/chores/${id}/complete`)).query({ date }).set(auth(u));
  const uncheck = (u: TestUser, id: string, date: string) =>
    request(app).delete(api(`/chores/${id}/complete`)).query({ date }).set(auth(u));

  it('체크하면 포인트 합계가 늘어요', async () => {
    const a = await check(parentA, brush, TODAY);
    expect(a.status).toBe(201);
    expect(a.body.completion).toMatchObject({ template_id: brush, member_id: childA, date: TODAY, points: 3, completed_by: parentAMember });
    expect(a.body.total_points).toBe(3);

    const b = await check(adminA, tidy, TODAY);
    expect(b.body.total_points).toBe(5);
  });

  it('같은 날 두 번 체크는 409, 합계는 그대로', async () => {
    const dup = await check(adminA, brush, TODAY);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CONFLICT');

    const next = await check(adminA, brush, TOMORROW); // 다른 날은 체크돼요
    expect(next.status).toBe(201);
    expect(next.body.total_points).toBe(8);
  });

  it('취소하면 포인트 합계가 줄어요', async () => {
    const res = await uncheck(adminA, brush, TOMORROW);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ member_id: childA, total_points: 5 });

    const again = await uncheck(adminA, brush, TOMORROW);
    expect(again.status).toBe(404);

    const tidyOff = await uncheck(parentA, tidy, TODAY);
    expect(tidyOff.body.total_points).toBe(3);
  });

  it('템플릿 포인트를 바꿔도 이미 받은 포인트는 그대로', async () => {
    await request(app).patch(api(`/chores/${brush}`)).set(auth(adminA)).send({ points: 10 });
    const res = await check(adminA, tidy, TODAY);
    expect(res.body.total_points).toBe(5); // 3(예전 양치) + 2(정리)
  });

  it('다른 가족의 할 일은 체크·취소 모두 404', async () => {
    expect((await check(adminB, brush, TOMORROW)).status).toBe(404);
    expect((await uncheck(adminB, brush, TODAY)).status).toBe(404);
  });

  it('날짜가 없거나 잘못되면 400', async () => {
    expect((await request(app).post(api(`/chores/${brush}/complete`)).set(auth(adminA))).status).toBe(400);
    expect((await check(adminA, brush, '2026-13-01')).status).toBe(400);
    expect((await check(adminA, 'not-a-uuid', TODAY)).status).toBe(400);
    expect((await check(adminA, '00000000-0000-4000-8000-000000000000', TODAY)).status).toBe(404);
  });

  it('본문으로 포인트를 보내도 무시하지 않고 400 (부풀리기 방지)', async () => {
    const res = await request(app)
      .post(api(`/chores/${brush}/complete`))
      .query({ date: TOMORROW, points: '100' })
      .set(auth(adminA));
    expect(res.status).toBe(400);
  });
});
