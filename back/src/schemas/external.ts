import { z } from 'zod';
import { normalizeIcalUrl } from '../services/ical.js';
import { memberId, text } from './common.js';

// 외부 연동 API 입력 (WU-06)

const searchQuery = (label: string) =>
  z.strictObject({
    q: z.string().trim().min(2, `${label}은(는) 2자 이상 적어 주세요.`).max(50, `${label}은(는) 50자까지예요.`),
  });

export const geocodeQuery = searchQuery('지역 이름');
export const schoolsQuery = searchQuery('학교 이름');

/** 구글 캘린더 iCal 주소만 받아요 (CL S-70). 통과하면 정리된 주소로 바뀌어요. */
export const icalUrl = z
  .string()
  .max(2000, '주소가 너무 길어요.')
  .transform((value, ctx) => {
    const normalized = normalizeIcalUrl(value);
    if (!normalized) {
      ctx.addIssue({
        code: 'custom',
        message: '구글 캘린더의 iCal 주소(https://calendar.google.com/calendar/ical/.../basic.ics)만 등록할 수 있어요.',
      });
      return z.NEVER;
    }
    return normalized;
  });

export const calendarFeedCreate = z.strictObject({
  member_id: memberId,
  label: text(50, '캘린더 이름'),
  ical_url: icalUrl,
});
