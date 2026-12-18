import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { dateIn } from '../src/lib/dates.js';
import { RECENT_MEMOS } from '../src/routes/dashboard.js';
import { createExternalServices } from '../src/services/index.js';

// 기상청 가짜 응답(kma-*.json)은 2026-12-19 01시 무렵 것이라 시계를 그때로 맞춰요. (now는 캐시·발표 시각에만 써요)
const KMA_NOW = () => Date.parse('2026-12-19T01:30:00+09:00');
import { fakeFetcher, fixture, hang, json, text } from './helpers/fakeFetch.js';
import { cleanupUsers, closeTestDb, createTestUser, type TestUser, testDb } from './helpers/supabase.js';

// WU-07 대시보드 집계 API 테스트.
// 샘플 데이터(DB/supabase/seed.sql)의 "우리 가족"을 고정 날짜 2026-12-18(금)로 옮겨 만들고,
// 그날의 응답 전체를 스냅숏(__snapshots__/dashboard.test.ts.snap)과 비교해요.
// 외부 응답(날씨·대기질·NEIS 급식·구글 iCal)은 모두 가짜예요. 가입 2번.

const fake = fakeFetcher();
const services = createExternalServices({ fetcher: fake.fetcher, neisApiKey: 'fake-neis-key', airKoreaApiKey: 'fake-airkorea-key', now: KMA_NOW });
const app = createApp(loadConfig(), services);

const created: TestUser[] = [];
let admin: TestUser; // 엄마 (가족 A 관리자)
let other: TestUser; // 옆집 (가족 B)
let householdA: string;
let mom: string;
let first: string; // 첫째 (학교 있음)
let second: string; // 둘째 (학교 없음)

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const dashboard = (u: TestUser, date?: string) =>
  request(app)
    .get(`/api/v1/dashboard${date ? `?date=${date}` : ''}`)
    .set(auth(u));

const D = '2026-12-18'; // 금요일. 이번 주 = 2026-12-14(월) ~ 2026-12-20(일)
const MOM_FEED =
  'https://calendar.google.com/calendar/ical/mom.test%40gmail.com/private-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/basic.ics';

const setDefaultRoutes = () => {
  fake.set('apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtNcst', () => json(fixture('kma-ncst.json')));
  fake.set('apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst', () => json(fixture('kma-vilage.json')));
  fake.set('apis.data.go.kr/B552584/MsrstnInfoInqireSvc/getMsrstnList', () => json(fixture('airkorea-stations.json')));
  fake.set('apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty', () => json(fixture('airkorea-measure.json')));
  fake.set('open.neis.go.kr/hub/mealServiceDietInfo', () => json(fixture('neis-meal.json')));
  fake.set('calendar.google.com', () => text(fixture('google-basic.ics')));
};

/** 응답 속 uuid를 처음 나온 순서대로 <id-1>, <id-2>…로 바꿔요 (가입할 때마다 바뀌는 값). */
function normalizeIds(body: unknown) {
  const ids = new Map<string, string>();
  const textBody = JSON.stringify(body).replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    (id) => {
      if (!ids.has(id)) ids.set(id, `<id-${ids.size + 1}>`);
      return ids.get(id)!;
    },
  );
  return JSON.parse(textBody);
}

const titles = (body: { week: { events: { title: string }[] } }) => body.week.events.map((e) => e.title);

/** 샘플 데이터와 같은 모양의 가족 A를 D 기준으로 만들어요 (postgres 권한, 로컬 DB). */
async function seedHouseholdA() {
  const db = testDb();
  const h = householdA;
  await db.query(
    `update public.households set name = '우리 가족', region_name = '인천광역시 연수구 송도3동',
       latitude = 37.3849, longitude = 126.6471 where id = $1`,
    [h],
  );
  await db.query(`update public.household_members set display_name = '엄마', color = '#E8590C' where id = $1`, [mom]);
  const kid = async (name: string, color: string, school: [string, string, string] | null) =>
    (
      await db.query(
        `insert into public.household_members
           (household_id, display_name, color, role, neis_office_code, neis_school_code, school_name, created_at)
         values ($1, $2, $3, 'child', $4, $5, $6, now() + interval '1 second' * $7) returning id`,
        [h, name, color, school?.[0] ?? null, school?.[1] ?? null, school?.[2] ?? null, name === '첫째' ? 1 : 2],
      )
    ).rows[0].id as string;
  first = await kid('첫째', '#2F9E44', ['E10', '7341253', '인천송명초등학교']);
  second = await kid('둘째', '#AE3EC9', null);

  // 일정 (시각은 서울 기준). 앞 6개는 샘플과 같고, 뒤는 주 경계 확인용.
  const events: [string | null, string, string, string, boolean][] = [
    [null, '가족 외식', '2026-12-19T18:00+09', '2026-12-19T20:00+09', false],
    [mom, '엄마 회사 회식', '2026-12-16T19:00+09', '2026-12-16T22:00+09', false],
    [mom, '엄마 출장', '2026-12-17T00:00+09', '2026-12-18T00:00+09', true],
    [first, '첫째 학교 공개수업', '2026-12-15T10:00+09', '2026-12-15T11:00+09', false],
    [second, '둘째 소풍', '2026-12-17T09:00+09', '2026-12-17T14:00+09', false],
    [null, '저녁 장보기', '2026-12-18T17:00+09', '2026-12-18T18:00+09', false],
    [null, '경계: 지난주에 끝남', '2026-12-13T23:00+09', '2026-12-14T00:00+09', false],
    [null, '경계: 지난주부터 이어짐', '2026-12-12T10:00+09', '2026-12-14T09:00+09', false],
    [null, '경계: 월요일 0시', '2026-12-14T00:00+09', '2026-12-14T00:00+09', false],
    [null, '경계: 일요일 밤~월요일', '2026-12-20T23:30+09', '2026-12-21T00:30+09', false],
    [null, '경계: 다음 주 월요일 0시', '2026-12-21T00:00+09', '2026-12-21T01:00+09', false],
  ];
  for (const [member, title, s, e, allDay] of events) {
    await db.query(
      `insert into public.events (household_id, member_id, title, starts_at, ends_at, all_day) values ($1, $2, $3, $4, $5, $6)`,
      [h, member, title, s, e, allDay],
    );
  }

  // 첫째 시간표 (월~금, 4교시) - seed.sql과 같은 규칙
  const subjects = ['국어', '수학', '통합', '창체', '음악', '체육', '영어', '미술'];
  for (let d = 1; d <= 5; d++) {
    for (let p = 1; p <= 4; p++) {
      await db.query(
        `insert into public.timetable_entries (household_id, member_id, weekday, period, subject) values ($1, $2, $3, $4, $5)`,
        [h, first, d, p, subjects[(d + p) % 8]],
      );
    }
  }

  const supplies: [string, number | null, string | null, string][] = [
    [first, 1, null, '실내화'],
    [first, 3, null, '리코더'],
    [first, 5, null, '체육복'],
    [first, null, D, '색종이'],
    [second, null, '2026-12-19', '도시락'],
  ];
  for (const [i, [member, wd, date, item]] of supplies.entries()) {
    await db.query(
      `insert into public.supplies (household_id, member_id, weekday, date, item, created_at)
       values ($1, $2, $3, $4, $5, now() + interval '1 second' * $6)`,
      [h, member, wd, date, item, i],
    );
  }

  const academies: [string, string, number, string, string][] = [
    [first, '피아노', 1, '15:00', '16:00'],
    [first, '태권도', 3, '16:00', '17:00'],
    [first, '피아노', 5, '15:00', '16:00'],
    [first, '영어', 5, '17:00', '18:00'],
    [second, '미술', 2, '14:00', '15:00'],
    [second, '수영', 5, '10:00', '11:00'],
  ];
  for (const [member, name, wd, s, e] of academies) {
    await db.query(
      `insert into public.academy_schedules (household_id, member_id, name, weekday, start_time, end_time)
       values ($1, $2, $3, $4, $5, $6)`,
      [h, member, name, wd, s, e],
    );
  }

  const chore = async (member: string, title: string, points: number, weekdays: number[], active: boolean, order: number) =>
    (
      await db.query(
        `insert into public.chore_templates (household_id, member_id, title, points, weekdays, active, created_at)
         values ($1, $2, $3, $4, $5, $6, now() + interval '1 second' * $7) returning id`,
        [h, member, title, points, weekdays, active, order],
      )
    ).rows[0].id as string;
  const brush = await chore(first, '양치하기', 1, [1, 2, 3, 4, 5, 6, 7], true, 1);
  await chore(first, '책 30분 읽기', 3, [1, 2, 3, 4, 5], true, 2);
  await chore(first, '방 청소 (주말)', 5, [6, 7], true, 3);
  await chore(first, '쉬는 할 일', 2, [1, 2, 3, 4, 5, 6, 7], false, 4);
  const toys = await chore(second, '장난감 정리', 2, [1, 2, 3, 4, 5, 6, 7], true, 5);
  // 지난 3일 + 오늘 양치 (포인트: 첫째 1×4 = 4, 둘째 2×3 = 6)
  for (const [template, date] of [
    [brush, '2026-12-15'],
    [brush, '2026-12-16'],
    [brush, '2026-12-17'],
    [brush, D],
    [toys, '2026-12-15'],
    [toys, '2026-12-16'],
    [toys, '2026-12-17'],
  ]) {
    await db.query(
      `insert into public.chore_completions (household_id, template_id, date, completed_by) values ($1, $2, $3, $4)`,
      [h, template, date, mom],
    );
  }

  for (const [date, menu] of [
    ['2026-12-17', '김치찌개'],
    [D, '불고기, 된장국'],
    ['2026-12-19', '카레라이스'],
  ]) {
    await db.query(`insert into public.meals (household_id, date, dinner_menu) values ($1, $2, $3)`, [h, date, menu]);
  }

  const lists: [string, string, boolean][] = [
    ['shopping', '우유', false],
    ['shopping', '계란 30구', false],
    ['shopping', '사과', true],
    ['todo', '가스 점검 신청', false],
    ['todo', '자동차 보험 갱신', false],
  ];
  for (const [i, [type, title, done]] of lists.entries()) {
    await db.query(
      `insert into public.list_items (household_id, list_type, title, done, created_at)
       values ($1, $2, $3, $4, '2026-12-10T00:00:00Z'::timestamptz + interval '1 minute' * $5)`,
      [h, type, title, done, i],
    );
  }

  // 메모 7개 → 최근 5개만
  const memos: [string, string][] = [
    ['이번 주 토요일 할머니 댁 방문해요!', '2026-12-17T09:00:00+09'],
    ['현관 전구 갈았어요.', '2026-12-18T07:30:00+09'],
    ['오래된 메모 1', '2026-12-01T09:00:00+09'],
    ['오래된 메모 2', '2026-12-02T09:00:00+09'],
    ['오래된 메모 3', '2026-12-03T09:00:00+09'],
    ['오래된 메모 4', '2026-12-04T09:00:00+09'],
    ['오래된 메모 5', '2026-12-05T09:00:00+09'],
  ];
  for (const [content, at] of memos) {
    await db.query(
      `insert into public.memos (household_id, content, author_member_id, created_at) values ($1, $2, $3, $4)`,
      [h, content, mom, at],
    );
  }

  // 기념일 (D-day 순 5개만 나와요: 오늘, 5, 12, 18, 40일 뒤. 2월 29일·지난 여행은 빠짐)
  const anniversaries: [string, string, boolean][] = [
    ['결혼기념일', '2014-12-30', true],
    ['첫째 생일', '2019-01-27', true],
    ['가족 여행', '2026-12-23', false],
    ['지난 여행', '2026-11-01', false],
    ['할머니 생신', '1950-01-05', true],
    ['우리 집 이사한 날', '2022-12-18', true],
    ['윤일 기념일', '2020-02-29', true],
  ];
  for (const [title, date, repeats] of anniversaries) {
    await db.query(
      `insert into public.anniversaries (household_id, title, date, repeats_yearly) values ($1, $2, $3, $4)`,
      [h, title, date, repeats],
    );
  }

  await db.query(
    `insert into public.calendar_feeds (household_id, member_id, label, ical_url) values ($1, $2, '엄마 회사', $3)`,
    [h, mom, MOM_FEED],
  );
}

beforeAll(async () => {
  admin = await createTestUser('dash-a');
  other = await createTestUser('dash-b');
  created.push(admin, other);
  const a = await request(app).post('/api/v1/households').set(auth(admin)).send({ name: 'A 가족' });
  expect(a.status).toBe(201);
  householdA = a.body.household.id;
  mom = (await request(app).get('/api/v1/me').set(auth(admin))).body.member.id;
  await seedHouseholdA();
});

beforeEach(() => {
  services.kma.clearCache();
  services.air.clearCache();
  services.ical.clearCache();
  services.neis.clearCache();
  fake.calls.length = 0;
  setDefaultRoutes();
});

afterAll(async () => {
  await cleanupUsers(created);
  await closeTestDb();
});

describe('인증·입력', () => {
  it('토큰 없음 → 401', async () => {
    expect((await request(app).get('/api/v1/dashboard')).status).toBe(401);
  });

  it('가족이 없으면 403 NO_HOUSEHOLD', async () => {
    const res = await dashboard(other, D);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NO_HOUSEHOLD');
  });

  it.each(['2026-02-30', '2026-12-1', 'today', '2026-12-18T00:00:00Z'])('잘못된 날짜 %s → 400', async (date) => {
    const res = await dashboard(admin, encodeURIComponent(date));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('모르는 조건 → 400', async () => {
    const res = await request(app).get(`/api/v1/dashboard?date=${D}&household_id=${householdA}`).set(auth(admin));
    expect(res.status).toBe(400);
  });
});

describe('샘플 데이터 스냅숏', () => {
  it(`${D}(금)의 응답 전체가 기대값과 같아요`, async () => {
    const res = await dashboard(admin, D);
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(normalizeIds(res.body)).toMatchSnapshot();
  });

  it('핵심 값 (스냅숏을 읽지 않아도 알 수 있게)', async () => {
    const { body } = await dashboard(admin, D);
    expect(body).toMatchObject({ date: D, weekday: 5, timezone: 'Asia/Seoul' });
    expect(body.week).toMatchObject({ start: '2026-12-14', end: '2026-12-20' });
    // 앱 일정 9개(경계 밖 2개 제외) + 구글 일정 13개 (WU-06 고정 파일의 이번 주 일정 수)
    expect(body.week.events.filter((e: { source: string }) => e.source === 'app')).toHaveLength(9);
    expect(body.week.events.filter((e: { source: string }) => e.source === 'google')).toHaveLength(13);
    // 시작 시각 순
    const starts = body.week.events.map((e: { starts_at: string }) => e.starts_at);
    expect([...starts].sort()).toEqual(starts);

    const [kid1, kid2] = body.kids;
    expect(kid1).toMatchObject({ display_name: '첫째', school_name: '인천송명초등학교', total_points: 4 });
    expect(kid1.timetable.map((t: { subject: string }) => t.subject)).toEqual(['영어', '미술', '국어', '수학']);
    expect(kid1.supplies.map((s: { item: string }) => s.item)).toEqual(['체육복', '색종이']);
    expect(kid1.academies.map((a: { name: string }) => a.name)).toEqual(['피아노', '영어']);
    expect(kid1.chores.map((c: { title: string; done: boolean }) => [c.title, c.done])).toEqual([
      ['양치하기', true],
      ['책 30분 읽기', false],
    ]);
    expect(kid1.school_meals.map((m: { type_name: string }) => m.type_name)).toEqual(['중식', '석식']);
    expect(kid2).toMatchObject({ display_name: '둘째', school_name: null, school_meals: null, total_points: 6 });
    expect(kid2.supplies).toEqual([]); // 도시락은 내일
    expect(kid2.academies.map((a: { name: string }) => a.name)).toEqual(['수영']);

    expect(body.dinner_menu).toBe('불고기, 된장국');
    expect(body.lists.shopping.map((i: { title: string }) => i.title)).toEqual(['우유', '계란 30구', '사과']);
    expect(body.lists.todo).toHaveLength(2);
    expect(body.memos).toHaveLength(RECENT_MEMOS);
    expect(body.memos[0].content).toBe('현관 전구 갈았어요.');
    expect(body).not.toHaveProperty('recycling');
    expect(body.anniversaries.map((a: { title: string; days_left: number }) => [a.title, a.days_left])).toEqual([
      ['우리 집 이사한 날', 0],
      ['가족 여행', 5],
      ['결혼기념일', 12],
      ['할머니 생신', 18],
      ['첫째 생일', 40],
    ]);
    expect(body.weather.today.date).toBeTruthy();
    expect(body.air_quality.pm10_grade).toBeTruthy();
  });
});

describe('날짜 계산 (Asia/Seoul)', () => {
  it('주 경계: 월요일 0시 시작 ~ 일요일 24시 끝, 걸친 일정은 포함', async () => {
    const { body } = await dashboard(admin, D);
    const t = titles(body);
    expect(t).toContain('경계: 지난주부터 이어짐');
    expect(t).toContain('경계: 월요일 0시');
    expect(t).toContain('경계: 일요일 밤~월요일');
    expect(t).not.toContain('경계: 지난주에 끝남');
    expect(t).not.toContain('경계: 다음 주 월요일 0시');
  });

  it('일요일은 같은 주, 월요일부터 다음 주', async () => {
    const sun = (await dashboard(admin, '2026-12-20')).body;
    expect(sun.week).toMatchObject({ start: '2026-12-14', end: '2026-12-20' });
    expect(titles(sun)).toEqual(titles((await dashboard(admin, D)).body));

    const mon = (await dashboard(admin, '2026-12-21')).body;
    expect(mon.week).toMatchObject({ start: '2026-12-21', end: '2026-12-27' });
    const appTitles = mon.week.events.filter((e: { source: string }) => e.source === 'app').map((e: { title: string }) => e.title);
    expect(appTitles).toEqual(['경계: 일요일 밤~월요일', '경계: 다음 주 월요일 0시']);
  });

  it('주말(토)은 시간표·평일 할 일이 없어요', async () => {
    const { body } = await dashboard(admin, '2026-12-19');
    expect(body.weekday).toBe(6);
    const [kid1, kid2] = body.kids;
    expect(kid1.timetable).toEqual([]);
    expect(kid1.chores.map((c: { title: string; done: boolean }) => [c.title, c.done])).toEqual([
      ['양치하기', false],
      ['방 청소 (주말)', false],
    ]);
    expect(kid2.supplies.map((s: { item: string }) => s.item)).toEqual(['도시락']);
    expect(body.dinner_menu).toBe('카레라이스');
  });

  it('연도 넘어가는 기념일 (12/31 기준)', async () => {
    const { body } = await dashboard(admin, '2026-12-31');
    expect(body.anniversaries.map((a: { title: string; next_date: string; days_left: number }) => [a.title, a.next_date, a.days_left])).toEqual([
      ['할머니 생신', '2027-01-05', 5],
      ['첫째 생일', '2027-01-27', 27],
      ['윤일 기념일', '2027-02-28', 59],
      ['우리 집 이사한 날', '2027-12-18', 352],
      ['결혼기념일', '2027-12-30', 364],
    ]);
    // 지나간 "한 번만" 기념일은 빠져요
    expect(body.anniversaries.map((a: { title: string }) => a.title)).not.toContain('가족 여행');
  });

  it('date를 빼면 가족 시간대의 오늘', async () => {
    const before = dateIn('Asia/Seoul');
    const { body } = await dashboard(admin);
    const after = dateIn('Asia/Seoul');
    expect([before, after]).toContain(body.date);
  });

  it('급식은 요청한 날짜로 불러요', async () => {
    await dashboard(admin, '2026-12-21');
    const neis = fake.calls.filter((u) => u.hostname === 'open.neis.go.kr');
    expect(neis).toHaveLength(1);
    expect(neis[0].searchParams.get('MLSV_YMD')).toBe('20261221');
    expect(neis[0].searchParams.get('SD_SCHUL_CODE')).toBe('7341253');
  });
});

describe('외부 연동 실패 → 그 칸만 오류', () => {
  /** 외부 연동 칸을 뺀 나머지 */
  const rest = (body: Record<string, unknown> & { kids: Record<string, unknown>[]; week: { events: { source: string }[] } }) => ({
    ...body,
    weather: undefined,
    air_quality: undefined,
    errors: undefined,
    kids: body.kids.map((k) => ({ ...k, school_meals: undefined })),
    week: { ...body.week, events: body.week.events.filter((e) => e.source === 'app') },
  });

  it('iCal·NEIS 오류여도 나머지는 정상 (200)', async () => {
    const ok = (await dashboard(admin, D)).body;
    services.ical.clearCache();
    services.neis.clearCache();
    fake.set('calendar.google.com', () => json({ error: 'gone' }, 404));
    fake.set('open.neis.go.kr/hub/mealServiceDietInfo', () => json({ error: 'down' }, 500));

    const res = await dashboard(admin, D);
    expect(res.status).toBe(200);
    expect(res.body.week.events.every((e: { source: string }) => e.source === 'app')).toBe(true);
    expect(res.body.kids[0].school_meals).toBeNull();
    expect(res.body.errors).toEqual([
      expect.objectContaining({ part: 'calendar', code: 'EXTERNAL_UNAVAILABLE', label: '엄마 회사' }),
      { part: 'school_meal', code: 'EXTERNAL_UNAVAILABLE', message: '급식 정보를 불러오지 못했어요.', member_id: first },
    ]);
    expect(rest(res.body)).toEqual(rest(ok));
    // 날씨는 그대로
    expect(res.body.weather).toEqual(ok.weather);
    // 오류 응답에 캘린더 주소를 넣지 않아요
    expect(JSON.stringify(res.body)).not.toContain('private-');
  });

  it('외부가 응답하지 않아도(시간 초과) 나머지는 정상', { timeout: 30_000 }, async () => {
    fake.set('calendar.google.com', hang);
    fake.set('open.neis.go.kr/hub/mealServiceDietInfo', hang);
    fake.set('apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst', hang);
    const res = await dashboard(admin, D);
    expect(res.status).toBe(200);
    expect(res.body.errors.map((e: { part: string }) => e.part).sort()).toEqual(['calendar', 'school_meal', 'weather']);
    expect(res.body.weather).toBeNull();
    expect(res.body.air_quality).not.toBeNull();
    expect(res.body.kids[0].chores).toHaveLength(2);
    expect(res.body.dinner_menu).toBe('불고기, 된장국');
  });

  it('급식이 없는 날은 오류가 아니라 빈 목록', async () => {
    fake.set('open.neis.go.kr/hub/mealServiceDietInfo', () => json(fixture('neis-nodata.json')));
    const res = await dashboard(admin, D);
    expect(res.body.kids[0].school_meals).toEqual([]);
    expect(res.body.errors).toEqual([]);
  });

  it('NEIS·공공데이터포털 키가 없으면 날씨·급식·미세먼지 칸만 오류', async () => {
    const noKey = createApp(loadConfig(), createExternalServices({ fetcher: fake.fetcher, now: KMA_NOW }));
    const res = await request(noKey).get(`/api/v1/dashboard?date=${D}`).set(auth(admin));
    expect(res.status).toBe(200);
    expect(res.body.errors.map((e: { part: string }) => e.part)).toEqual(['weather', 'air_quality', 'school_meal']);
    expect(res.body.air_quality).toBeNull();
    expect(res.body.weather).toBeNull();
    expect(res.body.kids[0].chores).toHaveLength(2);
    expect(res.body.kids[0].school_meals).toBeNull();
  });

  it('지역이 없으면 날씨 칸만 안내', async () => {
    const b = await request(app).post('/api/v1/households').set(auth(other)).send({ name: 'B 가족' });
    expect(b.status).toBe(201);
    const res = await dashboard(other, D);
    expect(res.status).toBe(200);
    expect(res.body.weather).toBeNull();
    expect(res.body.errors).toEqual([
      { part: 'region', code: 'REGION_NOT_SET', message: '가족 설정에서 지역을 먼저 정해 주세요.' },
    ]);
  });
});

describe('가족 격리', () => {
  it('다른 가족의 대시보드에는 우리 가족 데이터가 없어요', async () => {
    // B 가족은 '지역이 없으면' 테스트에서 만들었어요. 없으면 여기서 만들어요.
    const me = await request(app).get('/api/v1/me').set(auth(other));
    if (!me.body.member) {
      expect((await request(app).post('/api/v1/households').set(auth(other)).send({ name: 'B 가족' })).status).toBe(201);
    }
    const res = await dashboard(other, D);
    expect(res.status).toBe(200);
    expect(res.body.household.name).toBe('B 가족');
    expect(res.body.members).toHaveLength(1);
    expect(res.body.kids).toEqual([]);
    expect(res.body.week.events).toEqual([]);
    expect(res.body.memos).toEqual([]);
    expect(res.body.lists).toEqual({ shopping: [], todo: [] });
    expect(res.body.anniversaries).toEqual([]);
    expect(res.body.dinner_menu).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(householdA);
  });
});
