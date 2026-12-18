import { z } from 'zod';
import { TtlCache } from '../lib/cache.js';
import { ExternalError, type Fetcher, fetchJson } from './http.js';
import { type AirQuality, gradeLabel, gradePm10, gradePm25 } from './weather.js';

// 미세먼지: 에어코리아(한국환경공단), 공공데이터포털 API (TS §7, PRD Q-11).
// 1) 측정소정보 getMsrstnList: 전국 측정소와 위도(dmX)·경도(dmY). 하루 캐시.
// 2) 가족 좌표에서 가까운 PM10·PM2.5 측정소(50km 안)를 고르고,
// 3) 대기오염정보 getMsrstnAcctoRltmMesureDnsty(ver 1.3)로 최근 값. 30분 캐시.
//    가장 가까운 곳의 값이 비어 있으면(점검·장비 이상) 다음 측정소로 (최대 3곳).
// 인증키는 쿼리(serviceKey)로 보내요. 주소에 키가 들어가므로 주소를 로그·오류 메시지에 절대 남기지 않아요.

export const AIRKOREA_BASE = 'https://apis.data.go.kr/B552584';

const STATIONS_TTL_MS = 24 * 60 * 60 * 1000;
const AIR_TTL_MS = 30 * 60 * 1000;
const ERROR_TTL_MS = 60 * 1000;
const STATIONS_MAX_BYTES = 1024 * 1024; // 전국 약 700곳 ≈ 120KB
const AIR_MAX_BYTES = 256 * 1024;
const MAX_DISTANCE_KM = 50;
const MAX_STATIONS_TRIED = 3;

export interface Station {
  name: string;
  latitude: number;
  longitude: number;
}

const header = z.object({ resultCode: z.string(), resultMsg: z.string().optional() });
const envelope = <T extends z.ZodType>(item: T) =>
  z.object({
    response: z.object({
      header,
      body: z.object({ items: z.array(item).nullish() }).nullish(),
    }),
  });

const stationItem = z.object({
  stationName: z.string(),
  dmX: z.string().nullish(),
  dmY: z.string().nullish(),
  item: z.string().nullish(),
});

const measureItem = z.object({
  dataTime: z.string(),
  pm10Value: z.string().nullish(),
  pm25Value: z.string().nullish(),
  pm10Flag: z.string().nullish(),
  pm25Flag: z.string().nullish(),
});

function unwrap<T>(schema: z.ZodType<{ response: { header: { resultCode: string }; body?: { items?: T[] | null } | null } }>, raw: unknown): T[] {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ExternalError('invalid', 'unexpected airkorea response');
  const { header: h, body } = parsed.data.response;
  // 00: 정상. 키 오류 등은 다른 코드로 와요(코드만 남기고 메시지·주소는 남기지 않아요).
  if (h.resultCode !== '00') throw new ExternalError('http', `airkorea result ${h.resultCode}`);
  return body?.items ?? [];
}

const toNum = (v: string | null | undefined) => {
  if (v === null || v === undefined) return null;
  const n = Number(v.trim());
  return v.trim() !== '' && Number.isFinite(n) ? n : null;
};

/** 측정소 목록 → PM10·PM2.5를 재는, 좌표가 있는 곳만. dmX가 위도, dmY가 경도예요(2026-12 실제 확인). */
export function toStations(raw: unknown): Station[] {
  return unwrap(envelope(stationItem), raw).flatMap((s) => {
    const latitude = toNum(s.dmX);
    const longitude = toNum(s.dmY);
    const items = s.item ?? '';
    if (latitude === null || longitude === null || !items.includes('PM10') || !items.includes('PM2.5')) return [];
    return [{ name: s.stationName, latitude, longitude }];
  });
}

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function nearestStations(stations: Station[], latitude: number, longitude: number, limit = MAX_STATIONS_TRIED): Station[] {
  return stations
    .map((s) => ({ s, d: distanceKm(latitude, longitude, s.latitude, s.longitude) }))
    .filter(({ d }) => d <= MAX_DISTANCE_KM)
    .sort((a, b) => a.d - b.d || a.s.name.localeCompare(b.s.name))
    .slice(0, limit)
    .map(({ s }) => s);
}

/** "2026-12-18 24:00" → "2026-12-19T00:00" (한국 시간, Open-Meteo 때와 같은 모양) */
export function toObservedAt(dataTime: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(dataTime.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const t = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi)));
  if (Number.isNaN(t.getTime())) return null;
  return t.toISOString().slice(0, 16);
}

/** 최근 측정값 목록(새 것부터) → PM10·PM2.5가 하나라도 정상인 가장 최근 시각의 값. 없으면 null */
export function toAirQualityFromMeasures(raw: unknown, stationName: string): AirQuality | null {
  for (const item of unwrap(envelope(measureItem), raw)) {
    // 플래그가 있으면(통신장애·점검 등) 그 값은 쓰지 않아요.
    const pm10 = item.pm10Flag ? null : toNum(item.pm10Value);
    const pm25 = item.pm25Flag ? null : toNum(item.pm25Value);
    const observedAt = toObservedAt(item.dataTime);
    if ((pm10 === null && pm25 === null) || !observedAt) continue;
    const pm10Grade = gradePm10(pm10);
    const pm25Grade = gradePm25(pm25);
    return {
      observed_at: observedAt,
      pm10,
      pm2_5: pm25,
      pm10_grade: pm10Grade,
      pm2_5_grade: pm25Grade,
      pm10_grade_label: gradeLabel(pm10Grade),
      pm2_5_grade_label: gradeLabel(pm25Grade),
      station_name: stationName,
    };
  }
  return null;
}

export function createAirKoreaService(opts: { fetcher: Fetcher; apiKey?: string; now?: () => number }) {
  const stationsCache = new TtlCache<Station[]>({ ttlMs: STATIONS_TTL_MS, errorTtlMs: ERROR_TTL_MS, maxEntries: 1, now: opts.now });
  const airCache = new TtlCache<AirQuality>({ ttlMs: AIR_TTL_MS, errorTtlMs: ERROR_TTL_MS, maxEntries: 200, now: opts.now });

  function url(path: string, params: Record<string, string>) {
    if (!opts.apiKey) throw new ExternalError('not_configured', 'airkorea api key missing');
    const u = new URL(`${AIRKOREA_BASE}/${path}`);
    u.search = new URLSearchParams({ serviceKey: opts.apiKey, returnType: 'json', pageNo: '1', ...params }).toString();
    return u.href;
  }

  const stations = () =>
    stationsCache.getOrLoad('all', async () => {
      const raw = await fetchJson(url('MsrstnInfoInqireSvc/getMsrstnList', { numOfRows: '1000' }), {
        fetcher: opts.fetcher,
        maxBytes: STATIONS_MAX_BYTES,
      });
      const list = toStations(raw);
      if (list.length === 0) throw new ExternalError('invalid', 'airkorea station list empty');
      return list;
    });

  return {
    get configured() {
      return Boolean(opts.apiKey);
    },

    airQuality(loc: { latitude: number; longitude: number }): Promise<AirQuality> {
      // 좌표는 소수 셋째 자리(약 100m)까지만 키로 써요.
      const key = `${loc.latitude.toFixed(3)},${loc.longitude.toFixed(3)}`;
      return airCache.getOrLoad(key, async () => {
        if (!opts.apiKey) throw new ExternalError('not_configured', 'airkorea api key missing');
        const near = nearestStations(await stations(), loc.latitude, loc.longitude);
        if (near.length === 0) throw new ExternalError('invalid', 'no airkorea station nearby');
        for (const station of near) {
          const raw = await fetchJson(
            url('ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty', {
              stationName: station.name,
              dataTerm: 'DAILY',
              ver: '1.3',
              numOfRows: '6',
            }),
            { fetcher: opts.fetcher, maxBytes: AIR_MAX_BYTES },
          );
          const air = toAirQualityFromMeasures(raw, station.name);
          if (air) return air;
        }
        throw new ExternalError('invalid', 'no recent airkorea measurement');
      });
    },

    clearCache() {
      stationsCache.clear();
      airCache.clear();
    },
  };
}

export type AirKoreaService = ReturnType<typeof createAirKoreaService>;
