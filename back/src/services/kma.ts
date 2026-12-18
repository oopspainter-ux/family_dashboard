import { z } from 'zod';
import { TtlCache } from '../lib/cache.js';
import { ExternalError, type Fetcher, fetchJson } from './http.js';
import { type Condition, type DailyWeather, type Location, type Weather, needsUmbrella } from './weather.js';

// 날씨: 기상청 단기예보 조회서비스(공공데이터포털, TS §7, PRD Q-12).
// - 현재: 초단기실황 getUltraSrtNcst (매시 정시 관측, 10분 뒤부터)
// - 오늘·내일: 단기예보 getVilageFcst (02·05·08·11·14·17·20·23시 발표, 10분 뒤부터)
//   · 최신 발표분: 시간별 하늘·강수형태·강수확률·강수량
//   · 오늘 02시 발표분(02시 전이면 전날 23시): 오늘 최저·최고(TMN·TMX). 늦은 발표분에는 지난 시각이 빠져서요.
// 시각은 모두 한국 시간이에요. 인증키는 쿼리(serviceKey)로 보내므로 주소를 로그·오류 메시지에 남기지 않아요.

export const KMA_BASE = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0';

const WEATHER_TTL_MS = 30 * 60 * 1000;
const FORECAST_TTL_MS = 3 * 60 * 60 * 1000; // 발표분은 바뀌지 않아요
const ERROR_TTL_MS = 60 * 1000;
const MAX_BYTES = 1024 * 1024; // 단기예보 1000줄 ≈ 130KB
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const FORECAST_BASE_HOURS = [2, 5, 8, 11, 14, 17, 20, 23];
const RELEASE_DELAY_MIN = 15; // 발표 10분 뒤부터 받을 수 있어요. 여유를 둬요.

// ── 격자 변환 (기상청 Lambert Conformal Conic, 5km 격자) ──
export function toGrid(latitude: number, longitude: number): { nx: number; ny: number } {
  const RE = 6371.00877 / 5.0; // 지구 반경 / 격자 간격
  const DEG = Math.PI / 180;
  const slat1 = 30 * DEG;
  const slat2 = 60 * DEG;
  const olon = 126 * DEG;
  const olat = 38 * DEG;
  let sn = Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sf = (Math.pow(sf, sn) * Math.cos(slat1)) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
  ro = (RE * sf) / Math.pow(ro, sn);
  let ra = Math.tan(Math.PI * 0.25 + latitude * DEG * 0.5);
  ra = (RE * sf) / Math.pow(ra, sn);
  let theta = longitude * DEG - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  return {
    nx: Math.floor(ra * Math.sin(theta) + 43 + 0.5),
    ny: Math.floor(ro - ra * Math.cos(theta) + 136 + 0.5),
  };
}

const inGrid = ({ nx, ny }: { nx: number; ny: number }) => nx >= 1 && nx <= 149 && ny >= 1 && ny <= 253;

// ── 발표 시각 ──
type Kst = { date: string; hour: number; minute: number }; // date: YYYYMMDD
function kstParts(ms: number): Kst {
  const d = new Date(ms + KST_OFFSET_MS);
  return {
    date: d.toISOString().slice(0, 10).replace(/-/g, ''),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}
const kstDateOf = (ms: number) => kstParts(ms).date;
const hh = (h: number) => `${String(h).padStart(2, '0')}00`;
const dashed = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

/** 초단기실황 발표 시각: 정시 + 15분이 지났으면 이번 정시, 아니면 한 시간 전 */
export function observationBase(nowMs: number): { base_date: string; base_time: string } {
  const k = kstParts(nowMs);
  const ms = k.minute >= RELEASE_DELAY_MIN ? nowMs : nowMs - 60 * 60 * 1000;
  const b = kstParts(ms);
  return { base_date: b.date, base_time: hh(b.hour) };
}

/** 단기예보 최신 발표 시각 */
export function latestForecastBase(nowMs: number): { base_date: string; base_time: string } {
  const k = kstParts(nowMs);
  const minutes = k.hour * 60 + k.minute;
  const ready = FORECAST_BASE_HOURS.filter((h) => h * 60 + RELEASE_DELAY_MIN <= minutes);
  if (ready.length > 0) return { base_date: k.date, base_time: hh(ready[ready.length - 1]) };
  return { base_date: kstDateOf(nowMs - 24 * 60 * 60 * 1000), base_time: '2300' };
}

/** 오늘 최저·최고를 담은 발표분: 오늘 02시(02:15 전이면 전날 23시) */
export function dailyForecastBase(nowMs: number): { base_date: string; base_time: string } {
  const k = kstParts(nowMs);
  if (k.hour * 60 + k.minute >= 2 * 60 + RELEASE_DELAY_MIN) return { base_date: k.date, base_time: '0200' };
  return { base_date: kstDateOf(nowMs - 24 * 60 * 60 * 1000), base_time: '2300' };
}

// ── 응답 해석 ──
const envelope = <T extends z.ZodType>(item: T) =>
  z.object({
    response: z.object({
      header: z.object({ resultCode: z.string() }),
      body: z.object({ items: z.object({ item: z.array(item) }).nullish() }).nullish(),
    }),
  });
const obsItem = z.object({ category: z.string(), obsrValue: z.union([z.string(), z.number()]) });
const fcstItem = z.object({
  category: z.string(),
  fcstDate: z.string(),
  fcstTime: z.string(),
  fcstValue: z.union([z.string(), z.number()]),
});
export type ForecastItem = z.infer<typeof fcstItem>;

function unwrap<T>(schema: z.ZodType<{ response: { header: { resultCode: string }; body?: { items?: { item: T[] } | null } | null } }>, raw: unknown): T[] {
  const parsed = schema.safeParse(raw);
  // 키 오류는 다른 모양(OpenAPI_ServiceResponse)으로 와요 → invalid
  if (!parsed.success) throw new ExternalError('invalid', 'unexpected kma response');
  const { header, body } = parsed.data.response;
  if (header.resultCode !== '00') throw new ExternalError('http', `kma result ${header.resultCode}`);
  return body?.items?.item ?? [];
}

const toNum = (v: string | number | null | undefined) => {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  // 기상청 결측값은 +900 이상 / -900 이하예요.
  return Number.isFinite(n) && Math.abs(n) < 900 ? n : null;
};

/** 강수량(PCP) 글자 → mm. "강수없음" 0, "1mm 미만" 0.5, "1.0mm" 1, "30.0~50.0mm" 30, "50.0mm 이상" 50 */
export function parsePrecipitation(v: string | number): number | null {
  const s = String(v).trim();
  if (s === '' || s === '강수없음' || s === '0') return 0;
  if (s.includes('미만')) return 0.5;
  const m = /([\d.]+)/.exec(s);
  return m ? Number(m[1]) : null;
}

// PTY 강수형태: 실황 0 없음·1 비·2 비/눈·3 눈·5 빗방울·6 빗방울눈날림·7 눈날림, 예보 0·1·2·3·4 소나기
const PTY: Record<number, { condition: Condition; description: string }> = {
  1: { condition: 'rain', description: '비' },
  2: { condition: 'rain', description: '비 또는 눈' },
  3: { condition: 'snow', description: '눈' },
  4: { condition: 'rain', description: '소나기' },
  5: { condition: 'drizzle', description: '빗방울' },
  6: { condition: 'drizzle', description: '빗방울·눈날림' },
  7: { condition: 'snow', description: '눈날림' },
};
// SKY 하늘상태: 1 맑음·3 구름많음·4 흐림
const SKY: Record<number, { condition: Condition; description: string }> = {
  1: { condition: 'clear', description: '맑음' },
  3: { condition: 'partly_cloudy', description: '구름 많음' },
  4: { condition: 'cloudy', description: '흐림' },
};
const UNKNOWN = { condition: 'unknown' as Condition, description: '알 수 없음' };

function describe(pty: number | null, sky: number | null) {
  if (pty !== null && PTY[pty]) return PTY[pty];
  if (sky !== null && SKY[sky]) return SKY[sky];
  return UNKNOWN;
}

/** 시간별 예보 → { 'YYYYMMDD': { 'HHmm': { 카테고리: 값 } } } */
function byHour(items: ForecastItem[]) {
  const map = new Map<string, Map<string, Record<string, string | number>>>();
  for (const it of items) {
    const day = map.get(it.fcstDate) ?? new Map<string, Record<string, string | number>>();
    map.set(it.fcstDate, day);
    const slot = day.get(it.fcstTime) ?? {};
    day.set(it.fcstTime, slot);
    slot[it.category] = it.fcstValue;
  }
  return map;
}

function mode(values: number[]): number | null {
  if (values.length === 0) return null;
  const count = new Map<number, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
}

/** 하루 요약. latest(최신 발표분)를 우선, 최저·최고는 daily(02시 발표분)의 TMN·TMX를 우선 */
export function summarizeDay(date: string, latest: ForecastItem[], daily: ForecastItem[], fromTime = '0000'): DailyWeather | null {
  const hours = [...(byHour(latest).get(date) ?? new Map()).entries()]
    .filter(([t]) => t >= fromTime)
    .sort(([a], [b]) => a.localeCompare(b));
  const dailyHours = [...(byHour(daily).get(date) ?? new Map()).values()];
  if (hours.length === 0 && dailyHours.length === 0) return null;
  const all = hours.length > 0 ? hours.map(([, v]) => v) : dailyHours;

  const pick = (slots: Record<string, string | number>[], cat: string) =>
    slots.map((s) => toNum(s[cat] as string)).filter((n): n is number => n !== null);
  const firstOf = (cat: string) => pick(dailyHours, cat)[0] ?? pick(all, cat)[0] ?? null;
  const temps = [...pick(dailyHours, 'TMP'), ...pick(all, 'TMP')];

  const pops = pick(all, 'POP');
  const pcps = all.map((s) => (s.PCP === undefined ? null : parsePrecipitation(s.PCP))).filter((n): n is number => n !== null);
  const wet = pick(all, 'PTY').filter((p) => p > 0);
  const daytime = (hours.length > 0 ? hours : [...(byHour(daily).get(date) ?? new Map()).entries()])
    .filter(([t]) => t >= '0900' && t <= '1800')
    .map(([, v]) => v);
  const sky = mode(pick(daytime.length > 0 ? daytime : all, 'SKY'));

  return {
    date: dashed(date),
    temperature_max: firstOf('TMX') ?? (temps.length ? Math.max(...temps) : null),
    temperature_min: firstOf('TMN') ?? (temps.length ? Math.min(...temps) : null),
    precipitation_probability_max: pops.length ? Math.max(...pops) : null,
    precipitation_sum: pcps.length ? Math.round(pcps.reduce((a, b) => a + b, 0) * 10) / 10 : null,
    weather_code: null,
    ...describe(mode(wet), sky),
  };
}

export function toKmaWeather(input: {
  nowMs: number;
  observation: Record<string, string | number> | null;
  observationBase: { base_date: string; base_time: string };
  latest: ForecastItem[];
  daily: ForecastItem[];
}): Weather {
  const k = kstParts(input.nowMs);
  const tomorrow = kstDateOf(input.nowMs + 24 * 60 * 60 * 1000);
  const nowSlot = hh(k.hour);

  // 지금 시각과 가장 가까운 예보 칸 (실황에 없는 하늘 상태, 실황 실패 시 기온)
  const todayHours = [...(byHour(input.latest).get(k.date) ?? new Map()).entries()].sort(([a], [b]) => a.localeCompare(b));
  const nextSlot = todayHours.find(([t]) => t >= nowSlot)?.[1] ?? todayHours[todayHours.length - 1]?.[1] ?? {};

  const obsPty = input.observation ? toNum(input.observation.PTY as string) : null;
  const temp = input.observation ? toNum(input.observation.T1H as string) : null;
  const current = describe(obsPty !== null && obsPty > 0 ? obsPty : null, toNum(nextSlot.SKY as string));
  const today = summarizeDay(k.date, input.latest, input.daily, nowSlot) ?? summarizeDay(k.date, input.latest, input.daily);
  if (!today) throw new ExternalError('invalid', 'kma forecast has no today');

  const observed = input.observation
    ? `${dashed(input.observationBase.base_date)}T${input.observationBase.base_time.slice(0, 2)}:00`
    : `${dashed(k.date)}T${nowSlot.slice(0, 2)}:00`;

  return {
    observed_at: observed,
    current: {
      temperature: temp ?? toNum(nextSlot.TMP as string),
      apparent_temperature: null,
      precipitation: input.observation ? toNum(input.observation.RN1 as string) : null,
      weather_code: null,
      ...current,
    },
    today,
    tomorrow: summarizeDay(tomorrow, input.latest, input.daily),
    umbrella: needsUmbrella({
      probabilityMax: today.precipitation_probability_max,
      precipitationSum: today.precipitation_sum,
      currentCondition: current.condition,
    }),
  };
}

export function createKmaService(opts: { fetcher: Fetcher; apiKey?: string; now?: () => number }) {
  const now = opts.now ?? Date.now;
  const weatherCache = new TtlCache<Weather>({ ttlMs: WEATHER_TTL_MS, errorTtlMs: ERROR_TTL_MS, maxEntries: 200, now: opts.now });
  const forecastCache = new TtlCache<ForecastItem[]>({ ttlMs: FORECAST_TTL_MS, errorTtlMs: ERROR_TTL_MS, maxEntries: 400, now: opts.now });
  const limits = { fetcher: opts.fetcher, maxBytes: MAX_BYTES };

  function url(op: string, params: Record<string, string>) {
    if (!opts.apiKey) throw new ExternalError('not_configured', 'kma api key missing');
    const u = new URL(`${KMA_BASE}/${op}`);
    u.search = new URLSearchParams({ serviceKey: opts.apiKey, dataType: 'JSON', pageNo: '1', ...params }).toString();
    return u.href;
  }

  const forecast = (grid: { nx: number; ny: number }, base: { base_date: string; base_time: string }) =>
    forecastCache.getOrLoad(`${grid.nx},${grid.ny},${base.base_date}${base.base_time}`, async () =>
      unwrap(
        envelope(fcstItem),
        await fetchJson(url('getVilageFcst', { numOfRows: '1000', ...base, nx: String(grid.nx), ny: String(grid.ny) }), limits),
      ),
    );

  return {
    get configured() {
      return Boolean(opts.apiKey);
    },

    forecast(loc: Location): Promise<Weather> {
      const grid = toGrid(loc.latitude, loc.longitude);
      return weatherCache.getOrLoad(`${grid.nx},${grid.ny}`, async () => {
        if (!opts.apiKey) throw new ExternalError('not_configured', 'kma api key missing');
        if (!inGrid(grid)) throw new ExternalError('invalid', 'location outside kma grid');
        const nowMs = now();
        const obsBase = observationBase(nowMs);
        const [obs, latest, daily] = await Promise.allSettled([
          fetchJson(url('getUltraSrtNcst', { numOfRows: '20', ...obsBase, nx: String(grid.nx), ny: String(grid.ny) }), limits).then(
            (raw) => unwrap(envelope(obsItem), raw),
          ),
          forecast(grid, latestForecastBase(nowMs)),
          forecast(grid, dailyForecastBase(nowMs)),
        ]);
        if (latest.status === 'rejected') throw latest.reason;
        const observation =
          obs.status === 'fulfilled' && obs.value.length > 0 ? Object.fromEntries(obs.value.map((o) => [o.category, o.obsrValue])) : null;
        return toKmaWeather({
          nowMs,
          observation,
          observationBase: obsBase,
          latest: latest.value,
          daily: daily.status === 'fulfilled' ? daily.value : [],
        });
      });
    },

    clearCache() {
      weatherCache.clear();
      forecastCache.clear();
    },
  };
}

export type KmaService = ReturnType<typeof createKmaService>;
