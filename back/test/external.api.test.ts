import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createUserClient } from '../src/lib/supabase.js';
import { MAX_FEEDS_PER_HOUSEHOLD } from '../src/routes/calendarFeeds.js';
import { createExternalServices } from '../src/services/index.js';

// 기상청 가짜 응답(kma-*.json)은 2026-12-19 01시 무렵 것이라 시계를 그때로 맞춰요. (now는 캐시·발표 시각에만 써요)
const KMA_NOW = () => Date.parse('2026-12-19T01:30:00+09:00');
import { fakeFetcher, fixture, hang, json, text } from './helpers/fakeFetch.js';
import { cleanupUsers, closeTestDb, createTestUser, type TestUser, testDb } from './helpers/supabase.js';

// WU-06 외부 연동 API 테스트. 외부 응답은 모두 가짜예요(고정 JSON·iCal 파일).
// 가족 A(adminA) / 가족 B(adminB): B는 A의 캘린더를 보거나 지울 수 없어야 해요.

const fake = fakeFetcher();
const services = createExternalServices({ fetcher: fake.fetcher, neisApiKey: 'fake-neis-key', airKoreaApiKey: 'fake-airkorea-key', now: KMA_NOW });
const app = createApp(loadConfig(), services);
const noKeyApp = createApp(loadConfig(), createExternalServices({ fetcher: fake.fetcher, now: KMA_NOW }));

const created: TestUser[] = [];
let adminA: TestUser;
let adminB: TestUser;
let householdA: string;
let memberA: string;
let memberB: string;

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const api = (path: string) => `/api/v1${path}`;

const URL_1 = 'https://calendar.google.com/calendar/ical/mom.test%40gmail.com/private-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/basic.ics';
const URL_2 = 'https://calendar.google.com/calendar/ical/dad.test%40gmail.com/private-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/basic.ics';

const setDefaultRoutes = () => {
  fake.set('apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtNcst', () => json(fixture('kma-ncst.json')));
  fake.set('apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst', () => json(fixture('kma-vilage.json')));
  fake.set('apis.data.go.kr/B552584/MsrstnInfoInqireSvc/getMsrstnList', () => json(fixture('airkorea-stations.json')));
  fake.set('apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty', () => json(fixture('airkorea-measure.json')));
  fake.set('geocoding-api.open-meteo.com/v1/search', () => json(fixture('open-meteo-geocode.json')));
  fake.set('open.neis.go.kr/hub/schoolInfo', () => json(fixture('neis-schools.json')));
  fake.set('calendar.google.com', (url) =>
    url.pathname.includes('mom.test') ? text(fixture('google-basic.ics')) : json({ error: 'gone' }, 404),
  );
};

beforeAll(async () => {
  adminA = await createTestUser('ext-a');
  adminB = await createTestUser('ext-b');
  created.push(adminA, adminB);
  const a = await request(app).post(api('/households')).set(auth(adminA)).send({ name: 'A 가족' });
  expect(a.status).toBe(201);
  householdA = a.body.household.id;
  expect((await request(app).post(api('/households')).set(auth(adminB)).send({ name: 'B 가족' })).status).toBe(201);
  memberA = (await request(app).get(api('/me')).set(auth(adminA))).body.member.id;
  memberB = (await request(app).get(api('/me')).set(auth(adminB))).body.member.id;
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

describe('인증', () => {
  it.each(['/weather', '/geocode?q=서울', '/schools?q=서울', '/calendar-feeds'])('%s 토큰 없음 → 401', async (path) => {
    expect((await request(app).get(api(path))).status).toBe(401);
  });
});

describe('GET /weather', () => {
  it('지역을 정하지 않았으면 그 칸만 안내 (200)', async () => {
    const res = await request(app).get(api('/weather')).set(auth(adminA));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      region_name: null,
      weather: null,
      air_quality: null,
      errors: [{ part: 'region', code: 'REGION_NOT_SET', message: expect.any(String) }],
    });
    expect(fake.calls).toHaveLength(0);
  });

  it('지역을 정하면 날씨·대기질 (가짜 응답)', async () => {
    const patch = await request(app)
      .patch(api('/household'))
      .set(auth(adminA))
      .send({ region_name: '서울특별시', latitude: 37.5665, longitude: 126.978 });
    expect(patch.status).toBe(200);

    const res = await request(app).get(api('/weather')).set(auth(adminA));
    expect(res.status).toBe(200);
    expect(res.body.region_name).toBe('서울특별시');
    expect(res.body.errors).toEqual([]);
    expect(res.body.weather).toMatchObject({
      current: { temperature: -1.9, description: '흐림' },
      today: { date: '2026-12-19', temperature_min: -4, temperature_max: 2 },
      tomorrow: { date: '2026-12-20' },
      umbrella: { needed: false },
    });
    expect(res.body.air_quality).toMatchObject({ pm10_grade: 'moderate', pm2_5_grade: 'bad', station_name: '중구' });
    // 기상청: 서울 좌표 → 격자 60,127
    const kma = fake.calls.filter((u) => u.pathname.includes('VilageFcstInfoService'));
    expect(kma.length).toBeGreaterThan(0);
    expect(kma.every((u) => u.searchParams.get('nx') === '60' && u.searchParams.get('ny') === '127')).toBe(true);
    // 공공데이터포털 키는 쿼리로만 보내고 응답에는 넣지 않아요
    expect(JSON.stringify(res.body)).not.toContain('fake-airkorea-key');
  });

  it('대기질만 실패하면 그 부분만 오류 (CL: 외부 실패 시 부분 응답)', async () => {
    fake.set('apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty', () => json({ reason: 'down' }, 503));
    const res = await request(app).get(api('/weather')).set(auth(adminA));
    expect(res.status).toBe(200);
    expect(res.body.weather).not.toBeNull();
    expect(res.body.air_quality).toBeNull();
    expect(res.body.errors).toEqual([{ part: 'air_quality', code: 'EXTERNAL_UNAVAILABLE', message: '대기질을 불러오지 못했어요.' }]);
  });

  it('날씨가 시간 초과면 날씨만 오류, 서버는 정상', async () => {
    fake.set('apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst', hang);
    const res = await request(app).get(api('/weather')).set(auth(adminA));
    expect(res.status).toBe(200);
    expect(res.body.weather).toBeNull();
    expect(res.body.air_quality).not.toBeNull();
    expect(res.body.errors.map((e: { part: string }) => e.part)).toEqual(['weather']);
    expect((await request(app).get('/health')).status).toBe(200);
  }, 15_000);
});

describe('GET /geocode', () => {
  it('지역 검색 결과', async () => {
    const res = await request(app).get(api('/geocode')).query({ q: '서울' }).set(auth(adminA));
    expect(res.status).toBe(200);
    expect(res.body.results[0]).toMatchObject({ name: '서울', latitude: 37.566, longitude: 126.9784, timezone: 'Asia/Seoul' });
    expect(fake.calls[0].searchParams.get('name')).toBe('서울');
  });

  it.each([{}, { q: '서' }, { q: 'x'.repeat(51) }, { q: '서울', extra: '1' }])('잘못된 입력 400: %o', async (query) => {
    const res = await request(app).get(api('/geocode')).query(query).set(auth(adminA));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('외부 오류 → 503 (내용은 숨김)', async () => {
    fake.set('geocoding-api.open-meteo.com/v1/search', () => json({ error: true, reason: 'internal detail' }, 500));
    const res = await request(app).get(api('/geocode')).query({ q: '서울' }).set(auth(adminA));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('EXTERNAL_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain('internal detail');
  });
});

describe('GET /schools', () => {
  it('학교 검색 결과 (가짜 NEIS 응답)', async () => {
    const res = await request(app).get(api('/schools')).query({ q: '서울초당' }).set(auth(adminA));
    expect(res.status).toBe(200);
    expect(res.body.schools[0]).toEqual({
      neis_office_code: 'B10',
      neis_school_code: '7051166',
      school_name: '서울초당초등학교',
      office_name: '서울특별시교육청',
      school_kind: '초등학교',
      address: '서울특별시 도봉구 해등로32길 11',
    });
    // 키는 요청에만 쓰이고 응답에는 없어요 (CL S-53)
    expect(fake.calls[0].searchParams.get('KEY')).toBe('fake-neis-key');
    expect(JSON.stringify(res.body)).not.toContain('fake-neis-key');
  });

  it('NEIS 키 오류 → 503, 키는 응답에 없음', async () => {
    fake.set('open.neis.go.kr/hub/schoolInfo', () => json(fixture('neis-key-error.json')));
    const res = await request(app).get(api('/schools')).query({ q: '서울' }).set(auth(adminA));
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain('fake-neis-key');
  });

  it('키가 설정되지 않았으면 503 NEIS_NOT_CONFIGURED (외부 호출 없음)', async () => {
    const res = await request(noKeyApp).get(api('/schools')).query({ q: '서울' }).set(auth(adminA));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('NEIS_NOT_CONFIGURED');
    expect(fake.calls).toHaveLength(0);
  });
});

describe('/calendar-feeds', () => {
  let feed1: string;
  let feed2: string;

  it('등록 → 201, 응답에는 가린 주소만 (CL S-53)', async () => {
    const res = await request(app)
      .post(api('/calendar-feeds'))
      .set(auth(adminA))
      .send({ member_id: memberA, label: ' 엄마 캘린더 ', ical_url: URL_1 });
    expect(res.status).toBe(201);
    expect(res.body.feed).toMatchObject({
      member_id: memberA,
      label: '엄마 캘린더',
      ical_url_masked: 'https://calendar.google.com/calendar/ical/•••/private-•••/basic.ics',
      last_fetched_at: null,
      last_error: null,
    });
    expect(res.body.feed).not.toHaveProperty('ical_url');
    expect(JSON.stringify(res.body)).not.toMatch(/mom\.test|aaaaaaaa/);
    feed1 = res.body.feed.id;
    // 등록할 때 외부 호출은 하지 않아요
    expect(fake.calls).toHaveLength(0);

    const second = await request(app)
      .post(api('/calendar-feeds'))
      .set(auth(adminA))
      .send({ member_id: memberA, label: '아빠 캘린더', ical_url: URL_2 });
    expect(second.status).toBe(201);
    feed2 = second.body.feed.id;
  });

  it('목록에도 주소가 없어요', async () => {
    const res = await request(app).get(api('/calendar-feeds')).set(auth(adminA));
    expect(res.status).toBe(200);
    expect(res.body.feeds.map((f: { id: string }) => f.id)).toEqual([feed1, feed2]);
    expect(JSON.stringify(res.body)).not.toMatch(/mom\.test|dad\.test|aaaaaaaa|bbbbbbbb|ical_url"/);
  });

  it.each([
    'http://localhost/basic.ics',
    'http://127.0.0.1/calendar/ical/a/public/basic.ics',
    'http://169.254.169.254/latest/meta-data/',
    'https://10.1.2.3/calendar/ical/a/public/basic.ics',
    'https://evil.example/calendar/ical/a/public/basic.ics',
    'https://calendar.google.com.evil.example/calendar/ical/a/public/basic.ics',
    'https://calendar.google.com@127.0.0.1/calendar/ical/a/public/basic.ics',
    'file:///etc/passwd',
  ])('구글 캘린더가 아닌 주소·내부 IP 거부 (CL S-70): %s', async (ical_url) => {
    const res = await request(app).post(api('/calendar-feeds')).set(auth(adminA)).send({ member_id: memberA, label: 'x', ical_url });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('ical_url');
    // 오류 응답에 받은 주소를 되돌려 보내지 않아요
    expect(JSON.stringify(res.body)).not.toContain(ical_url);
  });

  it('잘못된 입력·중복·다른 가족 구성원', async () => {
    const bad = await request(app).post(api('/calendar-feeds')).set(auth(adminA)).send({ member_id: memberA, label: '', ical_url: URL_1 });
    expect(bad.status).toBe(400);
    const extra = await request(app)
      .post(api('/calendar-feeds'))
      .set(auth(adminA))
      .send({ member_id: memberA, label: 'x', ical_url: URL_1, household_id: householdA });
    expect(extra.status).toBe(400);
    const dup = await request(app).post(api('/calendar-feeds')).set(auth(adminA)).send({ member_id: memberA, label: '또', ical_url: URL_1 });
    expect(dup.status).toBe(409);
    const other = await request(app).post(api('/calendar-feeds')).set(auth(adminA)).send({ member_id: memberB, label: 'x', ical_url: URL_2.replace('dad.test', 'other.test') });
    expect(other.status).toBe(400);
    expect(other.body.error.code).toBe('INVALID_REFERENCE');
  });

  it('다른 가족은 목록에서 안 보이고 지울 수 없어요 (404)', async () => {
    const list = await request(app).get(api('/calendar-feeds')).set(auth(adminB));
    expect(list.status).toBe(200);
    expect(list.body.feeds).toEqual([]);
    expect((await request(app).delete(api(`/calendar-feeds/${feed1}`)).set(auth(adminB))).status).toBe(404);
    expect((await request(app).delete(api('/calendar-feeds/not-a-uuid')).set(auth(adminA))).status).toBe(400);
  });

  it('일정 불러오기: 실패한 캘린더만 빠지고 last_error 기록', async () => {
    const supabase = createUserClient(loadConfig(), adminA.token);
    const range = { from: new Date('2026-12-13T15:00:00Z'), to: new Date('2026-12-20T15:00:00Z') };
    const result = await services.ical.loadHouseholdEvents(supabase, householdA, range, 'Asia/Seoul');

    expect(result.events).toHaveLength(13);
    expect(result.events.every((e) => e.feed_id === feed1 && e.member_id === memberA)).toBe(true);
    expect(result.errors).toEqual([
      { feed_id: feed2, member_id: memberA, label: '아빠 캘린더', message: '캘린더 주소가 맞지 않거나 공유가 해제됐어요.' },
    ]);

    const list = await request(app).get(api('/calendar-feeds')).set(auth(adminA));
    const byId = Object.fromEntries(list.body.feeds.map((f: { id: string }) => [f.id, f]));
    expect(byId[feed1].last_fetched_at).not.toBeNull();
    expect(byId[feed1].last_error).toBeNull();
    expect(byId[feed2].last_error).toBe('캘린더 주소가 맞지 않거나 공유가 해제됐어요.');

    // 다시 성공하면 오류가 지워져요 (실패는 5분 기억하니 캐시를 비우고)
    services.ical.clearCache();
    fake.set('calendar.google.com', () => text(fixture('google-basic.ics')));
    const again = await services.ical.loadHouseholdEvents(supabase, householdA, range, 'Asia/Seoul');
    expect(again.errors).toEqual([]);
    expect(again.events).toHaveLength(26);
    const after = await request(app).get(api('/calendar-feeds')).set(auth(adminA));
    expect(after.body.feeds.every((f: { last_error: string | null }) => f.last_error === null)).toBe(true);
  });

  it('DB에 직접 넣은 내부 주소는 가져오지 않아요 (Supabase API 우회 대비)', async () => {
    // 가족 구성원은 공개 키로 calendar_feeds에 직접 쓸 수 있어요(RLS는 같은 가족만 확인) → 흉내
    const { rows } = await testDb().query(
      `insert into public.calendar_feeds (household_id, member_id, label, ical_url)
       values ($1, $2, '우회', 'https://169.254.169.254/latest/meta-data/') returning id`,
      [householdA, memberA],
    );
    const supabase = createUserClient(loadConfig(), adminA.token);
    const range = { from: new Date('2026-12-13T15:00:00Z'), to: new Date('2026-12-20T15:00:00Z') };
    const result = await services.ical.loadHouseholdEvents(supabase, householdA, range, 'Asia/Seoul');
    expect(fake.calls.every((u) => u.hostname === 'calendar.google.com')).toBe(true);
    expect(result.errors.filter((e) => e.label === '우회')).toEqual([
      { feed_id: rows[0].id, member_id: memberA, label: '우회', message: '구글 캘린더 주소가 아니라서 불러오지 않았어요.' },
    ]);
    await testDb().query('delete from public.calendar_feeds where id = $1', [rows[0].id]);
  });

  it(`가족당 ${MAX_FEEDS_PER_HOUSEHOLD}개까지 (409 LIMIT_REACHED)`, async () => {
    const before = (await request(app).get(api('/calendar-feeds')).set(auth(adminA))).body.feeds.length;
    for (let i = before; i < MAX_FEEDS_PER_HOUSEHOLD; i++) {
      const url = `https://calendar.google.com/calendar/ical/n${i}%40gmail.com/public/basic.ics`;
      expect((await request(app).post(api('/calendar-feeds')).set(auth(adminA)).send({ member_id: memberA, label: `c${i}`, ical_url: url })).status).toBe(201);
    }
    const res = await request(app)
      .post(api('/calendar-feeds'))
      .set(auth(adminA))
      .send({ member_id: memberA, label: 'over', ical_url: 'https://calendar.google.com/calendar/ical/over%40gmail.com/public/basic.ics' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LIMIT_REACHED');
  });

  it('삭제 → 204, 다시 지우면 404', async () => {
    expect((await request(app).delete(api(`/calendar-feeds/${feed2}`)).set(auth(adminA))).status).toBe(204);
    expect((await request(app).delete(api(`/calendar-feeds/${feed2}`)).set(auth(adminA))).status).toBe(404);
  });
});
