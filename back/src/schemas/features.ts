import { z } from 'zod';
import { atLeastOne, dateTime, isoDate, memberId, seconds, text, timeOfDay, weekday, weekdayList } from './common.js';

// 기능 리소스별 zod 스키마. 모두 strictObject라 household_id·member_id(수정 불가 리소스)·
// points 같은 서버/DB가 정하는 필드를 본문으로 보내면 400이에요.
// 수정 가능한 필드는 DB의 컬럼 단위 grant 목록과 같아요 (WU-02 마이그레이션).

const queryWeekday = z.coerce.number().int().min(1).max(7);
const queryBool = z.enum(['true', 'false']).transform((v) => v === 'true');

// ---------------------------------------------------------------- events (일정)
const eventShape = {
  member_id: memberId.nullable(), // null = 가족 전체
  title: text(100, '일정 제목'),
  starts_at: dateTime,
  ends_at: dateTime,
  all_day: z.boolean(),
};
const endsAfterStart = (o: { starts_at?: string; ends_at?: string }) =>
  !o.starts_at || !o.ends_at || Date.parse(o.ends_at) >= Date.parse(o.starts_at);
const timeOrderIssue = { message: '끝나는 시간은 시작 시간보다 빠를 수 없어요.', path: ['ends_at'] };

export const eventCreate = z
  .strictObject({ ...eventShape, member_id: eventShape.member_id.default(null), all_day: z.boolean().default(false) })
  .refine(endsAfterStart, timeOrderIssue);
export const eventUpdate = atLeastOne(z.strictObject(eventShape).partial()).refine(endsAfterStart, timeOrderIssue);
export const eventList = z.strictObject({
  from: dateTime.optional(), // 이 시각 이후에 끝나는 일정
  to: dateTime.optional(), // 이 시각 전에 시작하는 일정
  member_id: memberId.optional(),
});

// ---------------------------------------------------------------- timetable (아이 시간표)
const timetableShape = {
  weekday,
  period: z.number().int().min(1).max(10),
  subject: text(30, '과목'),
};
export const timetableCreate = z.strictObject({ member_id: memberId, ...timetableShape });
export const timetableUpdate = atLeastOne(z.strictObject(timetableShape).partial());
export const timetableList = z.strictObject({ member_id: memberId.optional(), weekday: queryWeekday.optional() });

// ---------------------------------------------------------------- supplies (준비물)
// 요일 반복(weekday) 또는 특정 날짜(date) 중 정확히 하나
const supplyShape = {
  weekday: weekday.nullable(),
  date: isoDate.nullable(),
  item: text(100, '준비물'),
};
const oneOfWeekdayDate = (o: { weekday?: number | null; date?: string | null }) =>
  (o.weekday == null) !== (o.date == null);
const weekdayDateIssue = { message: '요일과 날짜 중 하나만 정해 주세요.', path: ['date'] };

export const supplyCreate = z
  .strictObject({ member_id: memberId, ...supplyShape, weekday: weekday.nullish(), date: isoDate.nullish() })
  .refine(oneOfWeekdayDate, weekdayDateIssue);
// 요일 ↔ 날짜를 바꿀 때는 둘 다 보내요 (예: { weekday: null, date: '2026-12-24' }).
export const supplyUpdate = atLeastOne(z.strictObject(supplyShape).partial()).refine(
  (o) => !('weekday' in o) || !('date' in o) || oneOfWeekdayDate(o),
  weekdayDateIssue,
);
export const supplyList = z.strictObject({
  member_id: memberId.optional(),
  weekday: queryWeekday.optional(),
  date: isoDate.optional(),
});

// ---------------------------------------------------------------- academies (학원)
const academyShape = {
  name: text(50, '학원 이름'),
  weekday,
  start_time: timeOfDay,
  end_time: timeOfDay,
};
const endAfterStartTime = (o: { start_time?: string; end_time?: string }) =>
  !o.start_time || !o.end_time || seconds(o.end_time) > seconds(o.start_time);
const academyTimeIssue = { message: '끝나는 시간은 시작 시간보다 늦어야 해요.', path: ['end_time'] };

export const academyCreate = z
  .strictObject({ member_id: memberId, ...academyShape })
  .refine(endAfterStartTime, academyTimeIssue);
export const academyUpdate = atLeastOne(z.strictObject(academyShape).partial()).refine(
  endAfterStartTime,
  academyTimeIssue,
);
export const academyList = z.strictObject({ member_id: memberId.optional(), weekday: queryWeekday.optional() });

// ---------------------------------------------------------------- chores (할 일 템플릿)
const choreShape = {
  member_id: memberId,
  title: text(100, '할 일'),
  points: z.number().int().min(0).max(100),
  weekdays: weekdayList(1),
  active: z.boolean(),
};
export const choreCreate = z.strictObject({
  ...choreShape,
  points: choreShape.points.default(1),
  weekdays: choreShape.weekdays.default([1, 2, 3, 4, 5, 6, 7]),
  active: choreShape.active.default(true),
});
export const choreUpdate = atLeastOne(z.strictObject(choreShape).partial());
export const choreList = z.strictObject({ member_id: memberId.optional(), active: queryBool.optional() });
/** POST/DELETE /chores/:id/complete?date=YYYY-MM-DD */
export const choreCompleteQuery = z.strictObject({ date: isoDate });

// ---------------------------------------------------------------- meals (저녁 메뉴)
export const mealParams = z.strictObject({ date: isoDate });
export const mealPut = z.strictObject({ dinner_menu: text(200, '저녁 메뉴') });
export const mealList = z.strictObject({ from: isoDate.optional(), to: isoDate.optional() });

// ---------------------------------------------------------------- lists (장보기·공용 할 일)
const listShape = {
  list_type: z.enum(['shopping', 'todo']),
  title: text(100, '항목'),
  done: z.boolean(),
};
export const listCreate = z.strictObject({ ...listShape, done: listShape.done.default(false) });
export const listUpdate = atLeastOne(z.strictObject(listShape).partial());
export const listList = z.strictObject({ list_type: listShape.list_type.optional(), done: queryBool.optional() });

// ---------------------------------------------------------------- memos (메모)
// 작성자(author_member_id)는 DB 트리거가 로그인한 사용자로 채워요.
export const memoCreate = z.strictObject({ content: text(500, '메모') });
export const memoUpdate = memoCreate;

// ---------------------------------------------------------------- anniversaries (기념일)
const anniversaryShape = {
  title: text(50, '기념일 이름'),
  date: isoDate,
  repeats_yearly: z.boolean(),
};
export const anniversaryCreate = z.strictObject({
  ...anniversaryShape,
  repeats_yearly: anniversaryShape.repeats_yearly.default(true),
});
export const anniversaryUpdate = atLeastOne(z.strictObject(anniversaryShape).partial());
