import { z } from 'zod';
import { ExternalError, type Fetcher, fetchJson } from './http.js';

// 지역 검색: Open-Meteo Geocoding (키 필요 없음, 캐시 없음, TS §7).
// 날씨는 기상청(services/kma.ts, PRD Q-12), 미세먼지는 에어코리아(services/airkorea.ts, PRD Q-11).
// 응답 모양(Weather·AirQuality)과 우산·미세먼지 등급 판단은 여기 있어요.

export const OPEN_METEO = {
  geocoding: 'https://geocoding-api.open-meteo.com/v1/search',
} as const;

const MAX_BYTES = 256 * 1024;

export type Condition = 'clear' | 'partly_cloudy' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'thunder' | 'unknown';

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
export const gradeLabel = (grade: AirGrade | null): string | null => (grade ? GRADE_LABEL[grade] : null);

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
  // 내일 예보 (PRD B-1). 기상청 응답에 내일이 없으면 null.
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
  /** 에어코리아 측정소 이름 */
  station_name: string | null;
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

export function createWeatherService(opts: { fetcher: Fetcher }) {
  const limits = { fetcher: opts.fetcher, maxBytes: MAX_BYTES };

  return {
    async geocode(query: string): Promise<Place[]> {
      const url = new URL(OPEN_METEO.geocoding);
      url.search = new URLSearchParams({ name: query, count: '10', language: 'ko', format: 'json' }).toString();
      return toPlaces(await fetchJson(url.href, limits));
    },
  };
}

export type WeatherService = ReturnType<typeof createWeatherService>;
