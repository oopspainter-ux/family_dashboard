import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TtlCache } from '../src/lib/cache.js';
import { ExternalError, fetchText } from '../src/services/http.js';
import { createIcalService, expandIcs, maskIcalUrl, normalizeIcalUrl, zonedTimeToUtc } from '../src/services/ical.js';
import { createNeisService, parseDish, toMealDay, toSchools } from '../src/services/neis.js';
import {
  createKmaService,
  dailyForecastBase,
  type ForecastItem,
  latestForecastBase,
  observationBase,
  parsePrecipitation,
  summarizeDay,
  toGrid,
} from '../src/services/kma.js';
import { gradePm10, gradePm25, needsUmbrella, toPlaces } from '../src/services/weather.js';
import { fakeFetcher, fixture, hang, json, text } from './helpers/fakeFetch.js';
import {
  createAirKoreaService,
  nearestStations,
  toObservedAt,
  toStations,
} from '../src/services/airkorea.js';

// WU-06 외부 연동 서비스 테스트. 실제 외부 API는 부르지 않아요(가짜 응답·로컬 서버).

const realFetch = (input: string, init?: RequestInit) => fetch(input, init);

// ---------- 외부 호출 도우미: 시간·크기 제한, 리다이렉트 거부 (CL S-71, S-72) ----------
describe('fetchText (시간·크기 제한, 리다이렉트)', () => {
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/ok') return res.end('hello');
      if (req.url === '/slow') {
        const t = setTimeout(() => res.end('late'), 3_000);
        res.on('close', () => clearTimeout(t));
        return;
      }
      if (req.url === '/slow-body') {
        res.write('a');
        const t = setTimeout(() => res.end('b'), 3_000);
        res.on('close', () => clearTimeout(t));
        return;
      }
      if (req.url === '/big-declared') {
        res.writeHead(200, { 'content-length': String(5 * 1024 * 1024) });
        return res.end();
      }
      if (req.url === '/big-stream') {
        // Content-Length 없이 계속 보내기 (chunked)
        res.writeHead(200);
        let sent = 0;
        const push = () => {
          while (sent < 5 * 1024 * 1024) {
            sent += 64 * 1024;
            if (!res.write(Buffer.alloc(64 * 1024, 120))) return res.once('drain', push);
          }
          res.end();
        };
        res.on('close', () => (sent = Infinity));
        return push();
      }
      if (req.url === '/redirect') {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
        return res.end();
      }
      if (req.url === '/error') {
        res.writeHead(500);
        return res.end('boom');
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const expectKind = async (p: Promise<unknown>, kind: ExternalError['kind']) => {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ExternalError);
    expect((err as ExternalError).kind).toBe(kind);
    // 오류 메시지에 주소가 들어가지 않아요
    expect((err as Error).message).not.toContain('127.0.0.1');
  };

  it('정상 응답', async () => {
    expect(await fetchText(`${base}/ok`, { fetcher: realFetch })).toBe('hello');
  });

  it('응답이 늦으면 시간 제한에서 끊어요 (헤더 전)', async () => {
    const started = Date.now();
    await expectKind(fetchText(`${base}/slow`, { fetcher: realFetch, timeoutMs: 200 }), 'timeout');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('본문을 천천히 보내도 시간 제한에서 끊어요', async () => {
    await expectKind(fetchText(`${base}/slow-body`, { fetcher: realFetch, timeoutMs: 200 }), 'timeout');
  });

  it('Content-Length가 제한보다 크면 바로 거부', async () => {
    await expectKind(fetchText(`${base}/big-declared`, { fetcher: realFetch, maxBytes: 1024 }), 'too_large');
  });

  it('길이 표시 없이 계속 보내도 제한을 넘는 순간 끊어요', async () => {
    await expectKind(fetchText(`${base}/big-stream`, { fetcher: realFetch, maxBytes: 100 * 1024 }), 'too_large');
  });

  it('리다이렉트는 따라가지 않아요 (CL S-71)', async () => {
    await expectKind(fetchText(`${base}/redirect`, { fetcher: realFetch }), 'redirect');
  });

  it('HTTP 오류', async () => {
    await expectKind(fetchText(`${base}/error`, { fetcher: realFetch }), 'http');
  });

  it('연결 실패', async () => {
    await expectKind(fetchText('http://127.0.0.1:1/', { fetcher: realFetch, timeoutMs: 2_000 }), 'network');
  });

  it('제한에 걸린 뒤에도 서버는 정상', async () => {
    expect(await fetchText(`${base}/ok`, { fetcher: realFetch })).toBe('hello');
  });
});

describe('TtlCache', () => {
  it('기간 안에는 다시 부르지 않고, 지나면 다시 불러요. 동시 요청은 한 번만', async () => {
    let now = 0;
    let calls = 0;
    const cache = new TtlCache<number>({ ttlMs: 1000, now: () => now });
    const load = async () => ++calls;
    const [a, b] = await Promise.all([cache.getOrLoad('k', load), cache.getOrLoad('k', load)]);
    expect([a, b, calls]).toEqual([1, 1, 1]);
    now = 999;
    expect(await cache.getOrLoad('k', load)).toBe(1);
    now = 1000;
    expect(await cache.getOrLoad('k', load)).toBe(2);
  });

  it('실패는 errorTtlMs 동안 기억하고, 개수 제한을 넘으면 오래된 것부터 지워요', async () => {
    let now = 0;
    let calls = 0;
    const cache = new TtlCache<number>({ ttlMs: 1000, errorTtlMs: 100, maxEntries: 2, now: () => now });
    const fail = async () => {
      calls++;
      throw new Error('x');
    };
    await expect(cache.getOrLoad('e', fail)).rejects.toThrow();
    await expect(cache.getOrLoad('e', fail)).rejects.toThrow();
    expect(calls).toBe(1);
    now = 100;
    await expect(cache.getOrLoad('e', fail)).rejects.toThrow();
    expect(calls).toBe(2);

    await cache.getOrLoad('a', async () => 1);
    await cache.getOrLoad('b', async () => 2);
    expect(cache.size).toBe(2);
  });
});

// ---------- 날씨 ----------
describe('날씨 (기상청 단기예보, PRD Q-12)', () => {
  const NCST = 'apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtNcst';
  const VILAGE = 'apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst';
  const KEY = 'fake-airkorea-key';
  const incheon = { latitude: 37.45646, longitude: 126.70515, timezone: 'Asia/Seoul' };
  const at = (iso: string) => Date.parse(iso);
  const NOW = at('2026-12-19T01:30:00+09:00'); // 가짜 응답(kma-*.json)을 받은 시각
  const routes = () => ({
    [NCST]: () => json(fixture('kma-ncst.json')),
    [VILAGE]: () => json(fixture('kma-vilage.json')),
  });
  const vilage = () => JSON.parse(fixture('kma-vilage.json')) as { response: { body: { items: { item: ForecastItem[] } } } };

  it('격자 변환 (기상청 예제 좌표)', () => {
    expect(toGrid(37.5665, 126.978)).toEqual({ nx: 60, ny: 127 }); // 서울
    expect(toGrid(37.45646, 126.70515)).toEqual({ nx: 55, ny: 124 }); // 인천
    expect(toGrid(33.4996, 126.5312)).toEqual({ nx: 53, ny: 38 }); // 제주
  });

  it('발표 시각: 실황은 정시+15분, 단기예보는 02·05·…·23시+15분, 최저·최고는 02시분', () => {
    expect(observationBase(at('2026-12-19T01:14:00+09:00'))).toEqual({ base_date: '20261219', base_time: '0000' });
    expect(observationBase(at('2026-12-19T01:15:00+09:00'))).toEqual({ base_date: '20261219', base_time: '0100' });
    expect(observationBase(at('2026-12-19T00:05:00+09:00'))).toEqual({ base_date: '20261218', base_time: '2300' });
    expect(latestForecastBase(at('2026-12-19T02:14:00+09:00'))).toEqual({ base_date: '20261218', base_time: '2300' });
    expect(latestForecastBase(at('2026-12-19T02:15:00+09:00'))).toEqual({ base_date: '20261219', base_time: '0200' });
    expect(latestForecastBase(at('2026-12-19T13:00:00+09:00'))).toEqual({ base_date: '20261219', base_time: '1100' });
    expect(latestForecastBase(at('2026-12-19T23:59:00+09:00'))).toEqual({ base_date: '20261219', base_time: '2300' });
    expect(dailyForecastBase(at('2026-12-19T01:00:00+09:00'))).toEqual({ base_date: '20261218', base_time: '2300' });
    expect(dailyForecastBase(at('2026-12-19T15:00:00+09:00'))).toEqual({ base_date: '20261219', base_time: '0200' });
  });

  it('강수량 글자 → mm', () => {
    expect(['강수없음', '1mm 미만', '1.0mm', '30.0~50.0mm', '50.0mm 이상'].map(parsePrecipitation)).toEqual([0, 0.5, 1, 30, 50]);
  });

  it('가짜 응답 → 지금·오늘·내일 날씨 (응답 모양은 그대로), 키는 쿼리로만', async () => {
    const fake = fakeFetcher(routes());
    const weather = await createKmaService({ fetcher: fake.fetcher, apiKey: KEY, now: () => NOW }).forecast(incheon);
    expect(weather).toEqual({
      observed_at: '2026-12-19T01:00',
      current: {
        temperature: -1.9,
        apparent_temperature: null,
        precipitation: 0,
        weather_code: null,
        condition: 'cloudy',
        description: '흐림',
      },
      today: {
        date: '2026-12-19',
        temperature_max: 2,
        temperature_min: -4,
        precipitation_probability_max: 30,
        precipitation_sum: 0,
        weather_code: null,
        condition: 'cloudy',
        description: '흐림',
      },
      tomorrow: {
        date: '2026-12-20',
        temperature_max: 3,
        temperature_min: -6,
        precipitation_probability_max: 30,
        precipitation_sum: 0,
        weather_code: null,
        condition: 'cloudy',
        description: '흐림',
      },
      umbrella: { needed: false, reason: null },
    });
    const ncst = fake.calls.find((u) => u.pathname.endsWith('getUltraSrtNcst'))!;
    expect(Object.fromEntries(['base_date', 'base_time', 'nx', 'ny', 'dataType'].map((k) => [k, ncst.searchParams.get(k)]))).toEqual({
      base_date: '20261219',
      base_time: '0100',
      nx: '55',
      ny: '124',
      dataType: 'JSON',
    });
    expect(ncst.searchParams.get('serviceKey')).toBe(KEY);
    expect(JSON.stringify(weather)).not.toContain(KEY);
    // 01:30에는 최신 발표분과 최저·최고 발표분이 둘 다 전날 23시라 한 번만 불러요
    expect(fake.calls.filter((u) => u.pathname.endsWith('getVilageFcst')).map((u) => u.searchParams.get('base_time'))).toEqual(['2300']);
  });

  it('비 예보 → 하루 설명은 비, 우산 필요. 지금 비가 오면 현재도 비', async () => {
    const raw = vilage();
    for (const it of raw.response.body.items.item) {
      if (it.fcstDate !== '20261219' || it.fcstTime < '1200' || it.fcstTime > '1500') continue;
      if (it.category === 'PTY') it.fcstValue = '1';
      if (it.category === 'POP') it.fcstValue = '70';
      if (it.category === 'PCP') it.fcstValue = '1.0mm';
    }
    const ncst = JSON.parse(fixture('kma-ncst.json')) as { response: { body: { items: { item: { category: string; obsrValue: string }[] } } } };
    ncst.response.body.items.item.find((i) => i.category === 'PTY')!.obsrValue = '3';
    const fake = fakeFetcher({ [NCST]: () => json(ncst), [VILAGE]: () => json(raw) });
    const weather = await createKmaService({ fetcher: fake.fetcher, apiKey: KEY, now: () => NOW }).forecast(incheon);
    expect(weather.current).toMatchObject({ condition: 'snow', description: '눈' });
    expect(weather.today).toMatchObject({ condition: 'rain', description: '비', precipitation_probability_max: 70, precipitation_sum: 4 });
    expect(weather.umbrella).toEqual({ needed: true, reason: '지금 비나 눈이 와요' });
    expect(weather.tomorrow?.description).toBe('흐림');
  });

  it('실황이 실패해도 예보 기온으로, 내일이 없으면 null', async () => {
    const raw = vilage();
    raw.response.body.items.item = raw.response.body.items.item.filter((i) => i.fcstDate === '20261219');
    const fake = fakeFetcher({ [NCST]: () => json({ reason: 'down' }, 500), [VILAGE]: () => json(raw) });
    const weather = await createKmaService({ fetcher: fake.fetcher, apiKey: KEY, now: () => NOW }).forecast(incheon);
    expect(weather.current.temperature).toBe(-2); // 01시 예보 기온(TMP)
    expect(weather.observed_at).toBe('2026-12-19T01:00');
    expect(weather.tomorrow).toBeNull();
  });

  it('최저·최고는 02시 발표분의 TMN·TMX (늦은 발표분에는 지난 시각이 빠져요)', () => {
    const mk = (date: string, time: string, category: string, v: string): ForecastItem => ({ fcstDate: date, fcstTime: time, category, fcstValue: v });
    const latest = [mk('20261219', '1500', 'TMP', '5'), mk('20261219', '1500', 'SKY', '1'), mk('20261219', '1500', 'POP', '0')];
    const daily = [mk('20261219', '0600', 'TMN', '-3'), mk('20261219', '1500', 'TMX', '6'), mk('20261219', '0600', 'TMP', '-3')];
    expect(summarizeDay('20261219', latest, daily)).toMatchObject({ temperature_min: -3, temperature_max: 6, description: '맑음' });
    // 02시분이 없으면 시간별 기온에서 최저·최고
    expect(summarizeDay('20261219', latest, [])).toMatchObject({ temperature_min: 5, temperature_max: 5 });
    expect(summarizeDay('20261221', latest, daily)).toBeNull();
  });

  it('30분 캐시, 키 없음·격자 밖·키 오류는 실패 (오류에 키·주소 없음)', async () => {
    let now = NOW;
    const fake = fakeFetcher(routes());
    const svc = createKmaService({ fetcher: fake.fetcher, apiKey: KEY, now: () => now });
    await svc.forecast(incheon);
    const n = fake.calls.length;
    now += 29 * 60 * 1000;
    await svc.forecast(incheon);
    expect(fake.calls).toHaveLength(n);
    now += 60 * 1000;
    await svc.forecast(incheon);
    expect(fake.calls.length).toBeGreaterThan(n);

    const none = fakeFetcher({});
    await expect(createKmaService({ fetcher: none.fetcher }).forecast(incheon)).rejects.toMatchObject({ kind: 'not_configured' });
    expect(none.calls).toHaveLength(0);

    await expect(
      createKmaService({ fetcher: fake.fetcher, apiKey: KEY, now: () => NOW }).forecast({ latitude: 35.68, longitude: 139.69, timezone: 'Asia/Tokyo' }),
    ).rejects.toMatchObject({ kind: 'invalid' });

    const keyError = fakeFetcher({
      [NCST]: () => json(fixture('airkorea-key-error.json')),
      [VILAGE]: () =>
        json({ OpenAPI_ServiceResponse: { cmmMsgHeader: { errMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR', returnReasonCode: '30' } } }, 403),
    });
    const err = await createKmaService({ fetcher: keyError.fetcher, apiKey: KEY, now: () => NOW })
      .forecast(incheon)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExternalError);
    expect(String((err as Error).message)).not.toContain(KEY);
    expect(String((err as Error).message)).not.toContain('apis.data.go.kr');
  });

  it('우산 판단 기준', () => {
    const dry = { probabilityMax: 20, precipitationSum: 0, currentCondition: 'clear' as const };
    expect(needsUmbrella(dry)).toEqual({ needed: false, reason: null });
    expect(needsUmbrella({ ...dry, probabilityMax: 50 }).needed).toBe(true);
    expect(needsUmbrella({ ...dry, precipitationSum: 1 }).needed).toBe(true);
    expect(needsUmbrella({ ...dry, currentCondition: 'snow' }).needed).toBe(true);
    expect(needsUmbrella({ probabilityMax: null, precipitationSum: null, currentCondition: 'fog' }).needed).toBe(false);
  });

  it('미세먼지 등급 (환경부 기준)', () => {
    expect([gradePm10(30), gradePm10(31), gradePm10(81), gradePm10(151)]).toEqual(['good', 'moderate', 'bad', 'very_bad']);
    expect([gradePm25(15), gradePm25(16), gradePm25(36), gradePm25(76)]).toEqual(['good', 'moderate', 'bad', 'very_bad']);
  });

  it('지역 검색 결과 정리, 결과 없음은 빈 목록', async () => {
    expect(toPlaces(JSON.parse(fixture('open-meteo-geocode.json')))).toEqual([
      expect.objectContaining({ name: '서울', label: '서울특별시 서울', latitude: 37.566, timezone: 'Asia/Seoul' }),
      expect.objectContaining({ name: '강남', label: '전라북도 고창군 강남', admin2: '고창군' }),
    ]);
    expect(toPlaces({ generationtime_ms: 0.1 })).toEqual([]);
  });
});

// ---------- NEIS ----------
describe('NEIS (학교·급식)', () => {
  it('학교 검색 결과 → 구성원 학교 연결에 바로 쓸 수 있는 모양', () => {
    expect(toSchools(JSON.parse(fixture('neis-schools.json')))).toEqual([
      {
        neis_office_code: 'B10',
        neis_school_code: '7051166',
        school_name: '서울초당초등학교',
        office_name: '서울특별시교육청',
        school_kind: '초등학교',
        address: '서울특별시 도봉구 해등로32길 11',
      },
      {
        neis_office_code: 'J10',
        neis_school_code: '7530001',
        school_name: '테스트중학교',
        office_name: '경기도교육청',
        school_kind: '중학교',
        address: null,
      },
    ]);
  });

  it('급식: 줄 나누기, 알레르기 번호 정리, HTML은 글자로 (CL S-64)', () => {
    expect(toMealDay(JSON.parse(fixture('neis-meal.json')), '2026-12-18')).toEqual({
      date: '2026-12-18',
      meals: [
        {
          type_code: '2',
          type_name: '중식',
          calories: '994.4 Kcal',
          dishes: [
            { name: '칼슘강화찹쌀밥', allergens: [] },
            { name: '된장찌개', allergens: [5, 6] },
            { name: '콘치즈닭갈비', allergens: [2, 5, 6, 13, 15] },
            { name: '배추김치', allergens: [9, 13] },
            { name: '사과 & 배', allergens: [] },
            { name: '<script>alert(1)</script>', allergens: [] },
          ],
        },
        {
          type_code: '3',
          type_name: '석식',
          calories: '701.2 Kcal',
          dishes: [
            { name: '카레라이스', allergens: [2, 5, 6, 10, 13] },
            { name: '요구르트', allergens: [2] },
          ],
        },
      ],
    });
  });

  it('알레르기 표시 여러 형식', () => {
    expect(parseDish('된장국5.6.13.')).toEqual({ name: '된장국', allergens: [5, 6, 13] });
    expect(parseDish('우유 (2. 2. 99)')).toEqual({ name: '우유', allergens: [2] });
    expect(parseDish('비타민D 1000IU')).toEqual({ name: '비타민D 1000IU', allergens: [] });
    expect(parseDish('  ')).toBeNull();
  });

  it('데이터 없음(INFO-200)은 빈 급식, 인증키 오류는 오류', async () => {
    const fake = fakeFetcher({ 'open.neis.go.kr/hub/mealServiceDietInfo': () => json(fixture('neis-nodata.json')) });
    const svc = createNeisService({ fetcher: fake.fetcher, apiKey: 'fake-key' });
    expect(await svc.getMeals('B10', '7010057', '2026-12-19')).toEqual({ date: '2026-12-19', meals: [] });
    const url = fake.calls[0];
    expect(url.searchParams.get('MLSV_YMD')).toBe('20261219');
    expect(url.searchParams.get('ATPT_OFCDC_SC_CODE')).toBe('B10');

    fake.set('open.neis.go.kr/hub/schoolInfo', () => json(fixture('neis-key-error.json')));
    const err = await svc.searchSchools('서울').catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'http', message: 'neis ERROR-290' });
    expect((err as Error).message).not.toContain('fake-key');
  });

  it('NEIS에는 Accept: */* 로 보내요 (application/json 이면 NEIS가 500)', async () => {
    let accept: string | undefined;
    const fake = fakeFetcher({
      'open.neis.go.kr/hub/schoolInfo': (_url, init) => {
        accept = (init?.headers as Record<string, string>).accept;
        return json(fixture('neis-schools.json'));
      },
    });
    await createNeisService({ fetcher: fake.fetcher, apiKey: 'k' }).searchSchools('서울');
    expect(accept).toBe('*/*');
  });

  it('급식은 학교·날짜별 하루 캐시', async () => {
    let now = 0;
    const fake = fakeFetcher({ 'open.neis.go.kr/hub/mealServiceDietInfo': () => json(fixture('neis-meal.json')) });
    const svc = createNeisService({ fetcher: fake.fetcher, apiKey: 'fake-key', now: () => now });
    await svc.getMeals('B10', '7010057', '2026-12-18');
    now = 23 * 3600 * 1000;
    await svc.getMeals('B10', '7010057', '2026-12-18');
    expect(fake.calls).toHaveLength(1);
    await svc.getMeals('B10', '7010057', '2026-12-17');
    expect(fake.calls).toHaveLength(2);
  });

  it('키가 없거나 코드 모양이 이상하면 부르지 않아요', async () => {
    const fake = fakeFetcher();
    const noKey = createNeisService({ fetcher: fake.fetcher });
    expect(noKey.configured).toBe(false);
    await expect(noKey.searchSchools('서울')).rejects.toMatchObject({ kind: 'not_configured' });
    const svc = createNeisService({ fetcher: fake.fetcher, apiKey: 'k' });
    await expect(svc.getMeals('B10&KEY=x', '7010057', '2026-12-18')).rejects.toMatchObject({ kind: 'invalid' });
    expect(fake.calls).toHaveLength(0);
  });
});

// ---------- iCal ----------
const PRIVATE_URL =
  'https://calendar.google.com/calendar/ical/family.test%40gmail.com/private-0123456789abcdef0123456789abcdef/basic.ics';

describe('iCal 주소 검사 (CL S-70)', () => {
  it('구글 캘린더 iCal 주소만 통과', () => {
    expect(normalizeIcalUrl(PRIVATE_URL)).toBe(PRIVATE_URL);
    expect(normalizeIcalUrl(`  ${PRIVATE_URL}  `)).toBe(PRIVATE_URL);
    expect(normalizeIcalUrl('https://CALENDAR.google.com/calendar/ical/abc%40group.calendar.google.com/public/basic.ics')).toBe(
      'https://calendar.google.com/calendar/ical/abc%40group.calendar.google.com/public/basic.ics',
    );
  });

  it.each([
    'http://localhost/basic.ics',
    'http://127.0.0.1/calendar/ical/a/public/basic.ics',
    'http://169.254.169.254/latest/meta-data/',
    'https://10.0.0.1/calendar/ical/a/public/basic.ics',
    'https://192.168.0.1/calendar/ical/a/public/basic.ics',
    'https://[::1]/calendar/ical/a/public/basic.ics',
    'file:///etc/passwd',
    'ftp://calendar.google.com/calendar/ical/a/public/basic.ics',
    'http://calendar.google.com/calendar/ical/a/public/basic.ics', // https 아님
    'https://evil.example/calendar/ical/a/public/basic.ics',
    'https://calendar.google.com.evil.example/calendar/ical/a/public/basic.ics',
    'https://calendar.google.com@169.254.169.254/calendar/ical/a/public/basic.ics',
    'https://user:pw@calendar.google.com/calendar/ical/a/public/basic.ics',
    'https://calendar.google.com:8443/calendar/ical/a/public/basic.ics',
    'https://calendar.google.com/calendar/ical/a/public/basic.ics?redirect=http://127.0.0.1',
    'https://calendar.google.com/calendar/ical/a/public/basic.ics#x',
    'https://calendar.google.com/url?q=http://127.0.0.1/',
    'https://calendar.google.com/calendar/ical/a/../../../url/basic.ics',
    'https://calendar.google.com/calendar/ical/a/private-short/basic.ics',
    'https://calendar.google.com\\@127.0.0.1/calendar/ical/a/public/basic.ics',
    'https://calendar.google.com/calendar/ical/a b/public/basic.ics',
    'javascript:alert(1)',
    '',
  ])('거부: %s', (url) => {
    expect(normalizeIcalUrl(url)).toBeNull();
  });

  it('가린 주소에는 캘린더 id(이메일)와 비공개 토큰이 없어요 (CL S-53)', () => {
    const masked = maskIcalUrl(PRIVATE_URL);
    expect(masked).toBe('https://calendar.google.com/calendar/ical/•••/private-•••/basic.ics');
    expect(masked).not.toContain('family.test');
    expect(masked).not.toContain('0123456789abcdef');
  });
});

describe('iCal 해석·반복 일정 펼치기', () => {
  // 2026-12-14(월) 0시 ~ 2026-12-21(월) 0시, 서울 기준 한 주
  const week = { from: new Date('2026-12-13T15:00:00Z'), to: new Date('2026-12-20T15:00:00Z') };

  it('가짜 iCal 파일 → 이번 주 일정 (기대값과 같음)', () => {
    const events = expandIcs(fixture('google-basic.ics'), week, 'Asia/Seoul');
    const pills = Array.from({ length: 7 }, (_, i) => ({
      uid: 'pill@google.com',
      title: '약 먹기',
      starts_at: new Date(Date.UTC(2026, 11, 13 + i, 23, 0)).toISOString(),
      ends_at: new Date(Date.UTC(2026, 11, 13 + i, 23, 10)).toISOString(),
      all_day: false,
    }));
    const expected = [
      ...pills,
      // 반복 일정의 한 번만 바뀐 날 (19시 → 20시), 수요일은 EXDATE로 빠짐
      { uid: 'swim@google.com', title: '수영 (시간 변경)', starts_at: '2026-12-14T11:00:00.000Z', ends_at: '2026-12-14T12:00:00.000Z', all_day: false },
      { uid: 'dentist@google.com', title: '치과', starts_at: '2026-12-15T07:00:00.000Z', ends_at: '2026-12-15T08:00:00.000Z', all_day: false },
      { uid: 'meeting@google.com', title: '회의', starts_at: '2026-12-16T01:00:00.000Z', ends_at: '2026-12-16T02:00:00.000Z', all_day: false },
      // 다른 시간대(뉴욕 9시 = UTC 14시)
      { uid: 'ny@google.com', title: '뉴욕 통화', starts_at: '2026-12-17T14:00:00.000Z', ends_at: '2026-12-17T15:00:00.000Z', all_day: false },
      // 제목의 HTML은 그대로 글자 (CL S-64)
      { uid: 'html@google.com', title: '<script>alert(1)</script> & <b>굵게</b>', starts_at: '2026-12-18T00:00:00.000Z', ends_at: '2026-12-18T00:30:00.000Z', all_day: false },
      // 종일 일정: 가족 시간대의 0시, 끝은 포함하지 않는 다음 날
      { uid: 'trip@google.com', title: '가족 여행', starts_at: '2026-12-18T15:00:00.000Z', ends_at: '2026-12-20T15:00:00.000Z', all_day: true },
    ].sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.title.localeCompare(b.title));
    expect(events).toEqual(expected);
    // 범위 밖·취소·끝난 반복은 없음
    const titles = events.map((e) => e.title);
    expect(titles).not.toContain('범위 밖');
    expect(titles).not.toContain('취소된 일정');
    expect(titles).not.toContain('끝난 반복');
    expect(titles.filter((t) => t === '수영')).toHaveLength(0);
  });

  it('다음 주에는 수영이 월·수 원래 시간으로 나와요', () => {
    const next = { from: new Date('2026-12-20T15:00:00Z'), to: new Date('2026-12-27T15:00:00Z') };
    const swims = expandIcs(fixture('google-basic.ics'), next).filter((e) => e.uid === 'swim@google.com');
    expect(swims.map((e) => e.starts_at)).toEqual(['2026-12-21T10:00:00.000Z', '2026-12-23T10:00:00.000Z']);
  });

  it('iCal이 아니면 오류', () => {
    expect(() => expandIcs('<html>login</html>', week)).toThrow(ExternalError);
    expect(() => expandIcs('BEGIN:VCARD\r\nEND:VCARD\r\n', week)).toThrow(ExternalError);
  });

  it('시간대 변환 (서머타임 포함)', () => {
    expect(zonedTimeToUtc({ year: 2026, month: 7, day: 1, hour: 9 }, 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(zonedTimeToUtc({ year: 2026, month: 12, day: 1, hour: 9 }, 'America/New_York').toISOString()).toBe('2026-12-01T14:00:00.000Z');
    expect(zonedTimeToUtc({ year: 2026, month: 12, day: 14 }, 'Asia/Seoul').toISOString()).toBe('2026-12-13T15:00:00.000Z');
  });

  it('허용되지 않은 주소는 부르지 않고, 리다이렉트는 따라가지 않아요 (CL S-70, S-71)', async () => {
    const fake = fakeFetcher({
      'calendar.google.com': () =>
        new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }),
    });
    const svc = createIcalService({ fetcher: fake.fetcher });
    await expect(svc.fetchFeed('http://169.254.169.254/latest/meta-data/')).rejects.toMatchObject({ kind: 'not_allowed' });
    expect(fake.calls).toHaveLength(0);
    await expect(svc.fetchFeed(PRIVATE_URL)).rejects.toMatchObject({ kind: 'redirect' });
    expect(fake.calls.map((u) => u.hostname)).toEqual(['calendar.google.com']);
  });

  it('15분 캐시', async () => {
    let now = 0;
    const fake = fakeFetcher({ 'calendar.google.com': () => text(fixture('google-basic.ics')) });
    const svc = createIcalService({ fetcher: fake.fetcher, now: () => now });
    expect((await svc.fetchFeed(PRIVATE_URL)).fresh).toBe(true);
    now = 14 * 60 * 1000;
    expect((await svc.fetchFeed(PRIVATE_URL)).fresh).toBe(false);
    now = 15 * 60 * 1000;
    expect((await svc.fetchFeed(PRIVATE_URL)).fresh).toBe(true);
    expect(fake.calls).toHaveLength(2);
  });

  it('응답하지 않는 캘린더는 시간 제한(5초)에서 끊어요', async () => {
    const fake = fakeFetcher({ 'calendar.google.com': hang });
    await expect(createIcalService({ fetcher: fake.fetcher }).fetchFeed(PRIVATE_URL)).rejects.toMatchObject({ kind: 'timeout' });
  }, 10_000);
});

describe('에어코리아 미세먼지 (PRD Q-11)', () => {
  const STATIONS = 'apis.data.go.kr/B552584/MsrstnInfoInqireSvc/getMsrstnList';
  const MEASURE = 'apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty';
  const songdo = { latitude: 37.3849, longitude: 126.6471 };
  const KEY = 'fake-airkorea-key';

  it('측정소 목록: PM10·PM2.5를 재는 곳만, dmX=위도 dmY=경도', () => {
    const list = toStations(JSON.parse(fixture('airkorea-stations.json')));
    expect(list.map((s) => s.name)).toEqual(['송도', '논현', '중구']);
    expect(list[0]).toEqual({ name: '송도', latitude: 37.382084, longitude: 126.654663 });
    expect(nearestStations(list, songdo.latitude, songdo.longitude).map((s) => s.name)).toEqual(['송도', '논현', '중구']);
    // 50km보다 먼 곳만 있으면 고르지 않아요
    expect(nearestStations(list, 33.5, 126.53)).toEqual([]);
  });

  it('측정 시각 "24:00"은 다음 날 0시', () => {
    expect(toObservedAt('2026-12-18 24:00')).toBe('2026-12-19T00:00');
    expect(toObservedAt('2026-12-18 09:00')).toBe('2026-12-18T09:00');
    expect(toObservedAt('잘못된 값')).toBeNull();
  });

  it('가장 가까운 측정소의 최근 정상 값 (통신장애 시각은 건너뜀), 키는 쿼리로만', async () => {
    const fake = fakeFetcher({
      [STATIONS]: () => json(fixture('airkorea-stations.json')),
      [MEASURE]: () => json(fixture('airkorea-measure.json')),
    });
    const svc = createAirKoreaService({ fetcher: fake.fetcher, apiKey: KEY });
    expect(await svc.airQuality(songdo)).toEqual({
      observed_at: '2026-12-18T23:00',
      pm10: 42,
      pm2_5: 38,
      pm10_grade: 'moderate',
      pm2_5_grade: 'bad',
      pm10_grade_label: '보통',
      pm2_5_grade_label: '나쁨',
      station_name: '송도',
    });
    const measure = fake.calls.find((u) => u.pathname.endsWith('getMsrstnAcctoRltmMesureDnsty'))!;
    expect(measure.searchParams.get('stationName')).toBe('송도');
    expect(measure.searchParams.get('serviceKey')).toBe(KEY);
    expect(measure.searchParams.get('returnType')).toBe('json');

    // 캐시: 다시 불러도 외부 호출 없음 (측정소 목록 1번, 측정값 1번)
    await svc.airQuality(songdo);
    expect(fake.calls).toHaveLength(2);
  });

  it('가장 가까운 곳 값이 비어 있으면 다음 측정소', async () => {
    const fake = fakeFetcher({
      [STATIONS]: () => json(fixture('airkorea-stations.json')),
      [MEASURE]: (url) => json(fixture(url.searchParams.get('stationName') === '송도' ? 'airkorea-empty.json' : 'airkorea-measure.json')),
    });
    const air = await createAirKoreaService({ fetcher: fake.fetcher, apiKey: KEY }).airQuality(songdo);
    expect(air.station_name).toBe('논현');
  });

  it('키 오류(resultCode≠00)·키 없음·근처 측정소 없음은 실패 (주소·키를 오류에 넣지 않음)', async () => {
    const keyError = fakeFetcher({ [STATIONS]: () => json(fixture('airkorea-key-error.json')) });
    const err = await createAirKoreaService({ fetcher: keyError.fetcher, apiKey: KEY })
      .airQuality(songdo)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExternalError);
    expect(String((err as Error).message)).not.toContain(KEY);
    expect(String((err as Error).message)).not.toContain('apis.data.go.kr');

    const none = fakeFetcher({});
    await expect(createAirKoreaService({ fetcher: none.fetcher }).airQuality(songdo)).rejects.toMatchObject({ kind: 'not_configured' });
    expect(none.calls).toHaveLength(0);

    const far = fakeFetcher({ [STATIONS]: () => json(fixture('airkorea-stations.json')) });
    await expect(
      createAirKoreaService({ fetcher: far.fetcher, apiKey: KEY }).airQuality({ latitude: 35.68, longitude: 139.69 }),
    ).rejects.toMatchObject({ kind: 'invalid' });
  });
});
