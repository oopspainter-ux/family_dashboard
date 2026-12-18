import { Router } from 'express';
import { mapDbError, notFound } from '../lib/dbErrors.js';
import { AppError } from '../lib/errors.js';
import { log } from '../lib/logger.js';
import { getAuth } from '../middleware/auth.js';
import { getHousehold, loadHousehold, requireHousehold } from '../middleware/household.js';
import { validate, validQuery } from '../middleware/validate.js';
import { geocodeQuery, schoolsQuery } from '../schemas/external.js';
import type { ExternalServices } from '../services/index.js';
import { ExternalError } from '../services/http.js';

// 외부 연동 API (WU-06, TS §7·§8)
//   GET /weather      가족 지역의 날씨·대기질. 둘 중 하나가 실패해도 200, 실패한 칸만 errors에 넣어요.
//   GET /geocode?q=   지역 검색 (Open-Meteo)
//   GET /schools?q=   학교 검색 (NEIS)

export type PartError = {
  part: string;
  code: string;
  message: string;
  /** 대시보드: 어떤 아이의 급식(school_meal)·어떤 캘린더(calendar)가 실패했는지 */
  member_id?: string | null;
  feed_id?: string | null;
  label?: string | null;
};

const PART_MESSAGE: Record<string, string> = {
  weather: '날씨를 불러오지 못했어요.',
  air_quality: '대기질을 불러오지 못했어요.',
};

/** 외부 오류 기록: 종류만 남기고 주소·키는 남기지 않아요. */
export function logExternal(part: string, err: unknown) {
  log('warn', 'external request failed', {
    part,
    kind: err instanceof ExternalError ? err.kind : 'unknown',
    status: err instanceof ExternalError ? err.status : undefined,
  });
}

export type Region = { region_name: string | null; latitude: number | null; longitude: number | null; timezone: string };

/**
 * 가족 지역의 날씨·대기질. 던지지 않아요: 실패한 칸만 null + errors.
 * /weather와 /dashboard가 함께 써요.
 */
export async function loadWeather(services: ExternalServices, region: Region) {
  const errors: PartError[] = [];
  if (region.latitude === null || region.longitude === null) {
    errors.push({ part: 'region', code: 'REGION_NOT_SET', message: '가족 설정에서 지역을 먼저 정해 주세요.' });
    return { weather: null, air_quality: null, errors };
  }
  const loc = { latitude: region.latitude, longitude: region.longitude, timezone: region.timezone };
  const [weather, air] = await Promise.allSettled([services.weather.forecast(loc), services.weather.airQuality(loc)]);
  const pick = <T>(part: string, r: PromiseSettledResult<T>): T | null => {
    if (r.status === 'fulfilled') return r.value;
    logExternal(part, r.reason);
    errors.push({ part, code: 'EXTERNAL_UNAVAILABLE', message: PART_MESSAGE[part] });
    return null;
  };
  return { weather: pick('weather', weather), air_quality: pick('air_quality', air), errors };
}

/** 바로 응답하는 외부 검색(지역·학교)의 실패 → 503 */
function unavailable(err: unknown, what: string): AppError {
  if (err instanceof ExternalError && err.kind === 'timeout') {
    return new AppError(504, 'EXTERNAL_TIMEOUT', `${what} 응답이 늦어요. 잠시 후 다시 시도해 주세요.`);
  }
  return new AppError(503, 'EXTERNAL_UNAVAILABLE', `${what}에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.`);
}

export function externalRouter(services: ExternalServices) {
  const router = Router();

  router.get('/weather', loadHousehold, requireHousehold, async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { data, error } = await supabase
      .from('households')
      .select('region_name, latitude, longitude, timezone')
      .eq('id', householdId)
      .maybeSingle();
    if (error) throw mapDbError(error);
    if (!data) throw notFound('가족을 찾을 수 없어요.');

    const region = data as Region;
    res.json({ region_name: region.region_name, ...(await loadWeather(services, region)) });
  });

  router.get('/geocode', validate({ query: geocodeQuery }), async (req, res) => {
    const { q } = validQuery(req, geocodeQuery);
    try {
      res.json({ results: await services.weather.geocode(q) });
    } catch (err) {
      logExternal('geocode', err);
      throw unavailable(err, '지역 검색');
    }
  });

  router.get('/schools', validate({ query: schoolsQuery }), async (req, res) => {
    if (!services.neis.configured) {
      throw new AppError(503, 'NEIS_NOT_CONFIGURED', '학교 검색이 아직 설정되지 않았어요. 관리자에게 알려 주세요.');
    }
    const { q } = validQuery(req, schoolsQuery);
    try {
      res.json({ schools: await services.neis.searchSchools(q) });
    } catch (err) {
      logExternal('schools', err);
      throw unavailable(err, '학교 검색');
    }
  });

  return router;
}
