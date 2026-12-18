import { z } from 'zod';
import { TtlCache } from '../lib/cache.js';
import { ExternalError, type Fetcher, fetchJson } from './http.js';

// NEIS 교육정보 개방 포털: 학교 검색(schoolInfo), 급식(mealServiceDietInfo). TS §7.
// 인증키는 쿼리(KEY)로 보내요. 주소에 키가 들어가므로 주소를 로그·오류 메시지에 절대 남기지 않아요.

export const NEIS_BASE = 'https://open.neis.go.kr/hub';

const MEAL_TTL_MS = 24 * 60 * 60 * 1000; // 하루 (학교·날짜별)
const ERROR_TTL_MS = 5 * 60 * 1000;
const MAX_BYTES = 512 * 1024;

// 식품 알레르기 유발 물질 표시 번호 (식품 등의 표시·광고에 관한 법률 시행규칙)
export const ALLERGENS: Record<number, string> = {
  1: '난류',
  2: '우유',
  3: '메밀',
  4: '땅콩',
  5: '대두',
  6: '밀',
  7: '고등어',
  8: '게',
  9: '새우',
  10: '돼지고기',
  11: '복숭아',
  12: '토마토',
  13: '아황산류',
  14: '호두',
  15: '닭고기',
  16: '쇠고기',
  17: '오징어',
  18: '조개류',
  19: '잣',
};

export interface School {
  neis_office_code: string;
  neis_school_code: string;
  school_name: string;
  office_name: string | null;
  school_kind: string | null;
  address: string | null;
}

export interface Dish {
  name: string;
  allergens: number[];
}

export interface Meal {
  type_code: string;
  type_name: string;
  dishes: Dish[];
  calories: string | null;
}

export interface MealDay {
  date: string;
  meals: Meal[];
}

const resultSchema = z.object({ CODE: z.string(), MESSAGE: z.string().optional() });
const str = z.string().nullable().optional();
const schoolRow = z.object({
  ATPT_OFCDC_SC_CODE: z.string(),
  ATPT_OFCDC_SC_NM: str,
  SD_SCHUL_CODE: z.string(),
  SCHUL_NM: z.string(),
  SCHUL_KND_SC_NM: str,
  ORG_RDNMA: str,
});
const mealRow = z.object({
  MMEAL_SC_CODE: z.string(),
  MMEAL_SC_NM: z.string(),
  MLSV_YMD: z.string(),
  DDISH_NM: z.string().nullable(),
  CAL_INFO: str,
});

/**
 * NEIS 응답에서 행 목록을 꺼내요.
 * - 정상: `{ [service]: [{ head: [..., { RESULT }] }, { row: [...] }] }`
 * - 데이터 없음: `{ RESULT: { CODE: 'INFO-200' } }` → 빈 목록
 * - 그 밖(인증키 오류 ERROR-290 등): 오류. 메시지에는 결과 코드만 남겨요.
 */
export function neisRows(json: unknown, service: string): unknown[] {
  if (typeof json !== 'object' || json === null) throw new ExternalError('invalid', 'unexpected neis response');
  const obj = json as Record<string, unknown>;
  if ('RESULT' in obj) {
    const result = resultSchema.safeParse(obj.RESULT);
    if (!result.success) throw new ExternalError('invalid', 'unexpected neis response');
    if (result.data.CODE === 'INFO-200') return [];
    throw new ExternalError('http', `neis ${result.data.CODE.replace(/[^A-Z0-9-]/g, '')}`);
  }
  const body = obj[service];
  if (!Array.isArray(body)) throw new ExternalError('invalid', 'unexpected neis response');
  const rows: unknown[] = [];
  for (const part of body) {
    if (part && typeof part === 'object' && Array.isArray((part as { row?: unknown }).row)) {
      rows.push(...(part as { row: unknown[] }).row);
    }
  }
  return rows;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(s: string): string {
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * 급식 한 줄을 이름과 알레르기 번호로 나눠요.
 *   "된장찌개 (5.6)" → { name: "된장찌개", allergens: [5, 6] }
 *   "콘치즈닭갈비 (2.5.6.13.15)" / 옛 형식 "된장국5.6.13." 도 같아요.
 * 결과는 글자로만 다뤄요(화면에서 HTML로 해석하지 않음, CL S-64).
 */
export function parseDish(line: string): Dish | null {
  let text = decodeEntities(line.replace(/<[^>]*>/g, ''))
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  let allergens: number[] = [];
  const m = /\s*(?:\(([\d.\s]+)\)|((?:\d{1,2}\.)+))\s*$/.exec(text);
  if (m) {
    allergens = (m[1] ?? m[2])
      .split('.')
      .map((n) => Number(n.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 19);
    allergens = [...new Set(allergens)].sort((a, b) => a - b);
    text = text.slice(0, m.index).trim();
  }
  if (!text) return null;
  return { name: text.slice(0, 100), allergens };
}

export function parseDishes(ddish: string | null): Dish[] {
  if (!ddish) return [];
  return ddish
    .split(/<br\s*\/?>|\n/i)
    .map(parseDish)
    .filter((d): d is Dish => d !== null);
}

export function toSchools(json: unknown): School[] {
  return neisRows(json, 'schoolInfo').flatMap((row) => {
    const r = schoolRow.safeParse(row);
    if (!r.success) return [];
    return [
      {
        neis_office_code: r.data.ATPT_OFCDC_SC_CODE.trim(),
        neis_school_code: r.data.SD_SCHUL_CODE.trim(),
        school_name: r.data.SCHUL_NM.trim(),
        office_name: r.data.ATPT_OFCDC_SC_NM?.trim() || null,
        school_kind: r.data.SCHUL_KND_SC_NM?.trim() || null,
        address: r.data.ORG_RDNMA?.trim() || null,
      },
    ];
  });
}

export function toMealDay(json: unknown, date: string): MealDay {
  const meals = neisRows(json, 'mealServiceDietInfo')
    .flatMap((row) => {
      const r = mealRow.safeParse(row);
      if (!r.success) return [];
      return [
        {
          type_code: r.data.MMEAL_SC_CODE,
          type_name: r.data.MMEAL_SC_NM,
          dishes: parseDishes(r.data.DDISH_NM),
          calories: r.data.CAL_INFO?.trim() || null,
        },
      ];
    })
    .sort((a, b) => a.type_code.localeCompare(b.type_code));
  return { date, meals };
}

// 교육청 코드(예: B10), 학교 코드(예: 7010057) 모양 확인: 주소에 이상한 값이 들어가지 않게
const OFFICE_CODE = /^[A-Z0-9]{2,10}$/;
const SCHOOL_CODE = /^[0-9]{5,10}$/;

export function createNeisService(opts: { fetcher: Fetcher; apiKey?: string; now?: () => number }) {
  // NEIS 서버는 `Accept: application/json` 헤더를 받으면 500을 돌려줘요(2026-12 실제 확인). 그래서 */* 로 보내요.
  const limits = { fetcher: opts.fetcher, maxBytes: MAX_BYTES, accept: '*/*' };
  const mealCache = new TtlCache<MealDay>({ ttlMs: MEAL_TTL_MS, errorTtlMs: ERROR_TTL_MS, maxEntries: 500, now: opts.now });

  function url(service: string, params: Record<string, string>) {
    if (!opts.apiKey) throw new ExternalError('not_configured', 'neis api key missing');
    const u = new URL(`${NEIS_BASE}/${service}`);
    u.search = new URLSearchParams({ KEY: opts.apiKey, Type: 'json', pIndex: '1', ...params }).toString();
    return u.href;
  }

  return {
    configured: Boolean(opts.apiKey),

    async searchSchools(query: string): Promise<School[]> {
      return toSchools(await fetchJson(url('schoolInfo', { pSize: '20', SCHUL_NM: query }), limits));
    },

    /** date: YYYY-MM-DD */
    getMeals(officeCode: string, schoolCode: string, date: string): Promise<MealDay> {
      if (!OFFICE_CODE.test(officeCode) || !SCHOOL_CODE.test(schoolCode) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return Promise.reject(new ExternalError('invalid', 'invalid school code'));
      }
      return mealCache.getOrLoad(`${officeCode}:${schoolCode}:${date}`, async () => {
        const json = await fetchJson(
          url('mealServiceDietInfo', {
            pSize: '10',
            ATPT_OFCDC_SC_CODE: officeCode,
            SD_SCHUL_CODE: schoolCode,
            MLSV_YMD: date.replaceAll('-', ''),
          }),
          limits,
        );
        return toMealDay(json, date);
      });
    },

    clearCache() {
      mealCache.clear();
    },
  };
}

export type NeisService = ReturnType<typeof createNeisService>;
