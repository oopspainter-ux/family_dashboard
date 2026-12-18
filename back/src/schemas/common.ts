import { z } from 'zod';

// 여러 리소스가 함께 쓰는 zod 규칙. 글자 수·범위는 DB check 제약과 같아요 (WU-02 인계 메모).

export const idParams = z.strictObject({ id: z.uuid('id 형식이 올바르지 않아요.') });

/** 앞뒤 공백을 지운 뒤 1~max자 */
export const text = (max: number, label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label}을(를) 적어 주세요.`)
    .max(max, `${label}은(는) ${max}자까지예요.`);

export const memberId = z.uuid('구성원 id 형식이 올바르지 않아요.');
/** ISO 요일: 1(월)~7(일) */
export const weekday = z.number().int().min(1).max(7);
/** YYYY-MM-DD (실제 있는 날짜만) */
export const isoDate = z.iso.date('날짜는 YYYY-MM-DD 형식이에요.');
/** HH:MM 또는 HH:MM:SS */
export const timeOfDay = z.iso.time('시간은 HH:MM 형식이에요.');
/** 시간대가 붙은 ISO 날짜·시간 (예: 2026-12-18T09:00:00+09:00) */
export const dateTime = z.iso.datetime({ offset: true, message: '날짜·시간은 ISO 8601 형식이에요.' });

/** 중복 없는 요일 목록 */
export const weekdayList = (min: number) =>
  z
    .array(weekday)
    .min(min)
    .max(7)
    .refine((days) => new Set(days).size === days.length, '요일이 중복됐어요.');

/** 수정 요청: 바꿀 필드가 하나 이상 있어야 해요. */
export function atLeastOne<S extends z.ZodType<Record<string, unknown>>>(schema: S) {
  return schema.refine((o) => Object.keys(o).length > 0, '바꿀 항목을 하나 이상 보내 주세요.');
}

/** HH:MM[:SS] 비교용 (초 단위 숫자) */
export function seconds(time: string): number {
  const [h, m, s = '0'] = time.split(':');
  return Number(h) * 3600 + Number(m) * 60 + Number(s.split('.')[0]);
}
