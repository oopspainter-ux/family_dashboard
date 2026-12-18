import { z } from 'zod';
import { TtlCache } from '../lib/cache.js';
import { ExternalError, type Fetcher, fetchJson } from './http.js';

// 날씨·대기질·지역 검색: Open-Meteo (키 필요 없음, TS §7).
// 날씨·대기질은 30분 캐시, 지역 검색은 캐시 없음.

export const OPEN_METEO = {
  forecast: 'https://api.open-meteo.com/v1/forecast',
  airQuality: 'https://air-quality-api.open-meteo.com/v1/air-quality',
  geocoding: 'https://geocoding-api.open-meteo.com/v1/search',
} as const;

const CACHE_TTL_MS = 30 * 60 * 1000;
const ERROR_TTL_MS = 60 * 1000;
const MAX_BYTES = 256 * 1024;

export type Condition = 'clear' | 'partly_cloudy' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'thunder' | 'unknown';

// WMO 날씨 코드 → 화면용 분류와 한국어 설명
export function describeWeatherCode(code: number): { condition: Condition; description: string } {
  if (code === 0) return { condition: 'clear', description: '맑음' };
  if (code === 1) return { condition: 'clear', description: '대체로 맑음' };
  if (code === 2) return { condition: 'partly_cloudy', description: '구름 조금' };
  if (code === 3) return { condition: 'cloudy', description: '흐림' };
  if (code === 45 || code === 48) return { condition: 'fog', description: '안개' };
  if (code >= 51 && code <= 55) return { condition: 'drizzle', description: '이슬비' };
  if (code === 56 || code === 57) return { condition: 'drizzle', description: '어는 이슬비' };
  if (code >= 61 && code <= 65) return { condition: 'rain', description: '비' };
  if (code === 66 || code === 67) return { condition: 'rain', description: '어는 비' };
  if (code >= 71 && code <= 75) return { condition: 'snow', description: '눈' };
  if (code === 77) return { condition: 'snow', description: '싸락눈' };
  if (code >= 80 && code <= 82) return { condition: 'rain', description: '소나기' };
  if (code === 85 || code === 86) return { condition: 'snow', description: '소낙눈' };
  if (code === 95) return { condition: 'thunder', description: '뇌우' };
  if (code === 96 || code === 99) return { condition: 'thunder', description: '우박을 동반한 뇌우' };
  return { condition: 'unknown', description: '알 수 없음' };
}

const WET: Condition[] = ['drizzle', 'rain', 'snow', 'thunder'];
export const UMBRELLA_PROBABILITY = 50; // %
export const UMBRELLA_PRECIPITATION = 1; // mm

/**
 * "우산 필요" 판단: 오늘 강수 확률 최대값 50% 이상, 또는 오늘 강수량 합계 1mm 이상,
 * 또는 지금 비·눈이 오고 있으면 필요해요.
 */
export function needsUmbrella(input: {
  probabilityMax: number | null;
  precipitationSum: number | null;
  currentCondition: Condition;
}): { needed: boolean; reason: string | null } {
  if (WET.includes(input.currentCondition)) return { needed: true, reason: '지금 비나 눈이 와요' };
  if (input.probabilityMax !== null && input.probabilityMax >= UMBRELLA_PROBABILITY) {
    return { needed: true, reason: `강수 확률 ${input.probabilityMax}%` };
  }
  if (input.precipitationSum !== null && input.precipitationSum >= UMBRELLA_PRECIPITATION) {
    return { needed: true, reason: `예상 강수량 ${input.precipitationSum}mm` };
  }
  return { needed: false, reason: null };
}

export type AirGrade = 'good' | 'moderate' | 'bad' | 'very_bad';
const GRADE_LABEL: Record<AirGrade, string> = { good: '좋음', moderate: '보통', bad: '나쁨', very_bad: '매우 나쁨' };

// 환경부 미세먼지 예보 등급 기준 (㎍/㎥)
export function gradePm10(value: number | null): AirGrade | null {
  if (value === null) return null;
  if (value <= 30) return 'good';
  if (value <= 80) return 'moderate';
  if (value <= 150) return 'bad';
  return 'very_bad';
}
export function gradePm25(value: number | null): AirGrade | null {
  if (value === null) return null;
  if (value <= 15) return 'good';
  if (value <= 35) return 'moderate';
  if (value <= 75) return 'bad';
  return 'very_bad';
}

const num = z.number().nullable();
const forecastSchema = z.object({
  current: z.object({
    time: z.string(),
    temperature_2m: num,
    apparent_temperature: num.optional(),
    precipitation: num,
    weather_code: num,
  }),
  daily: z.object({
    time: z.array(z.string()).min(1),
    weather_code: z.array(num).min(1),
    temperature_2m_max: z.array(num).min(1),
    temperature_2m_min: z.array(num).min(1),
    precipitation_probability_max: z.array(num).min(1),
    precipitation_sum: z.array(num).min(1),
  }),
});

const airSchema = z.object({
  current: z.object({ time: z.string(), pm10: num, pm2_5: num }),
});

const geocodeSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        country: z.string().optional(),
        country_code: z.string().optional(),
        admin1: z.string().optional(),
        admin2: z.string().optional(),
        admin3: z.string().optional(),
        timezone: z.string().optional(),
      }),
    )
    .optional(),
});

export interface DailyWeather {
  date: string;
  temperature_max: number | null;
  temperature_min: number | null;
  precipitation_probability_max: number | null;
  precipitation_sum: number | null;
  weather_code: number | null;
  condition: Condition;
  description: string;
}

export interface Weather {
  observed_at: string;
  current: {
    temperature: number | null;
    apparent_temperature: number | null;
    precipitation: number | null;
    weather_code: number | null;
    condition: Condition;
    description: string;
  };
  today: DailyWeather;
  // 내일 예보 (PRD B-1). 외부 응답에 이틀째가 없으면 null.
  tomorrow: DailyWeather | null;
  umbrella: { needed: boolean; reason: string | null };
}

export interface AirQuality {
  observed_at: string;
  pm10: number | null;
  pm2_5: number | null;
  pm10_grade: AirGrade | null;
  pm2_5_grade: AirGrade | null;
  pm10_grade_label: string | null;
  pm2_5_grade_label: string | null;
}

export interface Place {
  name: string;
  label: string;
  admin1: string | null;
  admin2: string | null;
  country: string | null;
  country_code: string | null;
  latitude: number;
  longitude: number;
  timezone: string | null;
}

export interface Location {
  latitude: number;
  longitude: number;
  timezone: string;
}

function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ExternalError('invalid', 'unexpected external response');
  return parsed.data;
}

const codeOf = (code: number | null) => (code === null ? describeWeatherCode(-1) : describeWeatherCode(code));

export function toWeather(raw: unknown): Weather {
  const data = parse(forecastSchema, raw);
  const c = data.current;
  const d = data.daily;
  const current = { ...codeOf(c.weather_code) };
  const day = (i: number): DailyWeather => ({
    date: d.time[i],
    temperature_max: d.temperature_2m_max[i] ?? null,
    temperature_min: d.temperature_2m_min[i] ?? null,
    precipitation_probability_max: d.precipitation_probability_max[i] ?? null,
    precipitation_sum: d.precipitation_sum[i] ?? null,
    weather_code: d.weather_code[i] ?? null,
    ...codeOf(d.weather_code[i] ?? null),
  });
  return {
    observed_at: c.time,
    current: {
      temperature: c.temperature_2m,
      apparent_temperature: c.apparent_temperature ?? null,
      precipitation: c.precipitation,
      weather_code: c.weather_code,
      ...current,
    },
    today: day(0),
    tomorrow: d.time.length > 1 ? day(1) : null,
    umbrella: needsUmbrella({
      probabilityMax: d.precipitation_probability_max[0] ?? null,
      precipitationSum: d.precipitation_sum[0] ?? null,
      currentCondition: current.condition,
    }),
  };
}

export function toAirQuality(raw: unknown): AirQuality {
  const { current } = parse(airSchema, raw);
  const pm10Grade = gradePm10(current.pm10);
  const pm25Grade = gradePm25(current.pm2_5);
  return {
    observed_at: current.time,
    pm10: current.pm10,
    pm2_5: current.pm2_5,
    pm10_grade: pm10Grade,
    pm2_5_grade: pm25Grade,
    pm10_grade_label: pm10Grade && GRADE_LABEL[pm10Grade],
    pm2_5_grade_label: pm25Grade && GRADE_LABEL[pm25Grade],
  };
}

export function toPlaces(raw: unknown): Place[] {
  const { results = [] } = parse(geocodeSchema, raw);
  return results.map((r) => {
    const parts = [r.admin1, r.admin2, r.name].filter((p): p is string => Boolean(p));
    return {
      name: r.name,
      label: [...new Set(parts)].join(' '),
      admin1: r.admin1 ?? null,
      admin2: r.admin2 ?? null,
      country: r.country ?? null,
      country_code: r.country_code ?? null,
      latitude: r.latitude,
      longitude: r.longitude,
      timezone: r.timezone ?? null,
    };
  });
}

export function createWeatherService(opts: { fetcher: Fetcher; now?: () => number }) {
  const limits = { fetcher: opts.fetcher, maxBytes: MAX_BYTES };
  const cacheOpts = { ttlMs: CACHE_TTL_MS, errorTtlMs: ERROR_TTL_MS, maxEntries: 200, now: opts.now };
  const forecastCache = new TtlCache<Weather>(cacheOpts);
  const airCache = new TtlCache<AirQuality>(cacheOpts);
  // 좌표는 소수 셋째 자리(약 100m)까지만 키로 써요.
  const keyOf = (loc: Location) => `${loc.latitude.toFixed(3)},${loc.longitude.toFixed(3)},${loc.timezone}`;

  return {
    forecast(loc: Location): Promise<Weather> {
      return forecastCache.getOrLoad(keyOf(loc), async () => {
        const url = new URL(OPEN_METEO.forecast);
        url.search = new URLSearchParams({
          latitude: String(loc.latitude),
          longitude: String(loc.longitude),
          current: 'temperature_2m,apparent_temperature,precipitation,weather_code',
          daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum',
          timezone: loc.timezone,
          forecast_days: '2', // 오늘 + 내일
        }).toString();
        return toWeather(await fetchJson(url.href, limits));
      });
    },

    airQuality(loc: Location): Promise<AirQuality> {
      return airCache.getOrLoad(keyOf(loc), async () => {
        const url = new URL(OPEN_METEO.airQuality);
        url.search = new URLSearchParams({
          latitude: String(loc.latitude),
          longitude: String(loc.longitude),
          current: 'pm10,pm2_5',
          timezone: loc.timezone,
        }).toString();
        return toAirQuality(await fetchJson(url.href, limits));
      });
    },

    async geocode(query: string): Promise<Place[]> {
      const url = new URL(OPEN_METEO.geocoding);
      url.search = new URLSearchParams({ name: query, count: '10', language: 'ko', format: 'json' }).toString();
      return toPlaces(await fetchJson(url.href, limits));
    },

    clearCache() {
      forecastCache.clear();
      airCache.clear();
    },
  };
}

export type WeatherService = ReturnType<typeof createWeatherService>;
