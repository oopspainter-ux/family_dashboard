import { describe, expect, it } from 'vitest';
import {
  addDays,
  dateIn,
  daysBetween,
  isoWeekday,
  nextOccurrence,
  safeTimeZone,
  startOfDay,
  weekOf,
} from '../src/lib/dates.js';

// WU-07 날짜 계산 단위 테스트: 자정·주 경계·연도 넘어가는 기념일 (가족 시간대 Asia/Seoul)

const SEOUL = 'Asia/Seoul';

describe('자정 (가족 시간대의 오늘)', () => {
  it('서울 자정 직전·직후', () => {
    // 서울 = UTC+9 → 서울 0시 = 전날 15:00Z
    expect(dateIn(SEOUL, Date.parse('2026-12-18T14:59:59.999Z'))).toBe('2026-12-18');
    expect(dateIn(SEOUL, Date.parse('2026-12-18T15:00:00.000Z'))).toBe('2026-12-19');
  });

  it('UTC로는 아직 어제여도 서울은 오늘 (오전 0~9시)', () => {
    expect(dateIn(SEOUL, Date.parse('2026-12-31T16:30:00Z'))).toBe('2027-01-01');
    expect(dateIn('UTC', Date.parse('2026-12-31T16:30:00Z'))).toBe('2026-12-31');
  });

  it('하루의 시작 시각은 가족 시간대 0시', () => {
    expect(startOfDay('2026-12-18', SEOUL).toISOString()).toBe('2026-12-17T15:00:00.000Z');
    expect(startOfDay('2027-01-01', SEOUL).toISOString()).toBe('2026-12-31T15:00:00.000Z');
    // 서머타임이 있는 시간대도 그날의 0시 (뉴욕 2026-03-08 = 서머타임 시작일, 0시는 아직 EST)
    expect(startOfDay('2026-03-08', 'America/New_York').toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(startOfDay('2026-03-09', 'America/New_York').toISOString()).toBe('2026-03-09T04:00:00.000Z');
  });

  it('모르는 시간대는 Asia/Seoul', () => {
    expect(safeTimeZone('Mars/Olympus')).toBe(SEOUL);
    expect(safeTimeZone(null)).toBe(SEOUL);
    expect(safeTimeZone('Europe/London')).toBe('Europe/London');
  });
});

describe('요일과 주 경계 (월~일)', () => {
  it('ISO 요일 1(월)~7(일)', () => {
    expect(isoWeekday('2026-12-14')).toBe(1);
    expect(isoWeekday('2026-12-18')).toBe(5);
    expect(isoWeekday('2026-12-20')).toBe(7);
  });

  it.each([
    ['2026-12-14', '2026-12-14', '2026-12-20'], // 월요일 = 첫날
    ['2026-12-18', '2026-12-14', '2026-12-20'],
    ['2026-12-20', '2026-12-14', '2026-12-20'], // 일요일 = 마지막 날
    ['2026-12-21', '2026-12-21', '2026-12-27'], // 다음 주
    ['2027-01-01', '2026-12-28', '2027-01-03'], // 연도를 걸친 주
    ['2028-03-01', '2028-02-28', '2028-03-05'], // 윤년 2월을 걸친 주
  ])('%s → %s ~ %s', (date, start, end) => {
    expect(weekOf(date)).toEqual({ start, end });
  });

  it('날짜 더하기·빼기 (월·연도 넘김)', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(daysBetween('2026-12-18', '2027-01-05')).toBe(18);
  });
});

describe('기념일 D-day', () => {
  const today = '2026-12-18';

  it('오늘이면 D-day (0)', () => {
    expect(nextOccurrence('2010-12-18', true, today)).toEqual({ next_date: '2026-12-18', days_left: 0 });
  });

  it('올해 아직 안 왔으면 올해', () => {
    expect(nextOccurrence('2015-12-30', true, today)).toEqual({ next_date: '2026-12-30', days_left: 12 });
  });

  it('올해 지났으면 내년 (연도 넘어감)', () => {
    expect(nextOccurrence('2020-01-05', true, today)).toEqual({ next_date: '2027-01-05', days_left: 18 });
    expect(nextOccurrence('2020-12-17', true, today)).toEqual({ next_date: '2027-12-17', days_left: 364 });
    // 연말에서 본 1월 1일
    expect(nextOccurrence('1990-01-01', true, '2026-12-31')).toEqual({ next_date: '2027-01-01', days_left: 1 });
  });

  it('2월 29일은 평년에 2월 28일, 윤년에 2월 29일', () => {
    expect(nextOccurrence('2020-02-29', true, today)).toEqual({ next_date: '2027-02-28', days_left: 72 });
    expect(nextOccurrence('2020-02-29', true, '2027-12-01')).toEqual({ next_date: '2028-02-29', days_left: 90 });
    expect(nextOccurrence('2020-02-29', true, '2028-02-29')).toEqual({ next_date: '2028-02-29', days_left: 0 });
  });

  it('아직 오지 않은 날짜는 그 날짜 그대로 (반복이어도 처음 맞는 날)', () => {
    expect(nextOccurrence('2027-06-01', true, today)).toEqual({ next_date: '2027-06-01', days_left: 165 });
    expect(nextOccurrence('2026-12-23', false, today)).toEqual({ next_date: '2026-12-23', days_left: 5 });
  });

  it('한 번만인 기념일이 지났으면 null', () => {
    expect(nextOccurrence('2026-12-17', false, today)).toBeNull();
    expect(nextOccurrence('2026-12-18', false, today)).toEqual({ next_date: '2026-12-18', days_left: 0 });
  });
});
