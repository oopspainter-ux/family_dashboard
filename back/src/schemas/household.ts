import { z } from 'zod';
import { atLeastOne, text, timeOfDay, weekdayList } from './common.js';

// 가족 설정 변경 (관리자, PATCH /household). 범위는 DB check 제약과 같아요.
const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const householdUpdate = atLeastOne(
  z
    .strictObject({
      name: text(50, '가족 이름'),
      region_name: z.string().trim().min(1).max(100).nullable(),
      latitude: z.number().min(-90).max(90).nullable(),
      longitude: z.number().min(-180).max(180).nullable(),
      timezone: z.string().min(1).max(64).refine(isTimeZone, '알 수 없는 시간대예요.'),
      recycling_weekdays: weekdayList(0),
      slideshow_idle_minutes: z.number().int().min(1).max(120),
      slideshow_night_start: timeOfDay.nullable(),
      slideshow_night_end: timeOfDay.nullable(),
    })
    .partial(),
);
