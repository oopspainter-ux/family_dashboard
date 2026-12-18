import { isValidTimeZone, zonedTimeToUtc } from '../services/ical.js';

// 대시보드 날짜 계산 (WU-07). 날짜는 'YYYY-MM-DD' 글자로 다루고, 계산은 UTC 달력으로 해요.
// "오늘"과 하루·한 주의 경계 시각은 가족 시간대(기본 Asia/Seoul) 기준이에요.
// - 요일: ISO 1(월) ~ 7(일). DB의 weekday·weekdays·recycling_weekdays와 같아요.
// - 한 주: 월요일 ~ 일요일 (WEEK_STARTS_ON).

export const DEFAULT_TIME_ZONE = 'Asia/Seoul';
/** 한 주의 첫 요일 (ISO 1 = 월요일) */
export const WEEK_STARTS_ON = 1;

const DAY_MS = 86_400_000;

function parse(date: string): { year: number; month: number; day: number } {
  const [year, month, day] = date.split('-').map(Number);
  return { year, month, day };
}

function fromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function utcMs(date: string): number {
  const { year, month, day } = parse(date);
  return Date.UTC(year, month - 1, day);
}

/** 모르는 시간대면 기본 시간대로 */
export function safeTimeZone(tz: string | null | undefined): string {
  return tz && isValidTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
}

/** 그 시각에 tz 시간대에서의 날짜 */
export function dateIn(timeZone: string, instant: number | Date = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDays(date: string, days: number): string {
  return fromUtcMs(utcMs(date) + days * DAY_MS);
}

/** 두 날짜 사이 날 수 (to - from) */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcMs(to) - utcMs(from)) / DAY_MS);
}

/** ISO 요일 1(월) ~ 7(일) */
export function isoWeekday(date: string): number {
  const d = new Date(utcMs(date)).getUTCDay(); // 0(일) ~ 6(토)
  return d === 0 ? 7 : d;
}

/** 그 날짜가 속한 주의 첫날·마지막 날 */
export function weekOf(date: string): { start: string; end: string } {
  const offset = (isoWeekday(date) - WEEK_STARTS_ON + 7) % 7;
  const start = addDays(date, -offset);
  return { start, end: addDays(start, 6) };
}

/** tz 시간대에서 그 날짜 0시의 실제 시각 */
export function startOfDay(date: string, timeZone: string): Date {
  return zonedTimeToUtc(parse(date), timeZone);
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** 그 해의 기념일 날짜. 2월 29일은 평년에 2월 28일로 봐요. */
function inYear(month: number, day: number, year: number): string {
  const d = month === 2 && day === 29 && !isLeapYear(year) ? 28 : day;
  return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * 다가오는 기념일 날짜와 D-day.
 * - 매년 반복: 오늘 이후(오늘 포함) 가장 가까운 그날. 연도가 넘어가면 내년 날짜.
 * - 한 번만: 그 날짜. 이미 지났으면 null.
 * days_left 0 = 오늘(D-day), 1 = 내일(D-1).
 */
export function nextOccurrence(
  date: string,
  repeatsYearly: boolean,
  today: string,
): { next_date: string; days_left: number } | null {
  // 아직 오지 않은 날짜(반복이어도 처음 맞는 날)는 그 날짜 그대로
  if (date >= today) return { next_date: date, days_left: daysBetween(today, date) };
  if (!repeatsYearly) return null;
  const { month, day } = parse(date);
  const year = parse(today).year;
  let next = inYear(month, day, year);
  if (next < today) next = inYear(month, day, year + 1);
  return { next_date: next, days_left: daysBetween(today, next) };
}
