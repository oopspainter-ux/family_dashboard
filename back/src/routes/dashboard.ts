import type { SupabaseClient } from '@supabase/supabase-js';
import { Router } from 'express';
import { addDays, dateIn, isoWeekday, nextOccurrence, safeTimeZone, startOfDay, weekOf } from '../lib/dates.js';
import { mapDbError, notFound } from '../lib/dbErrors.js';
import { getAuth } from '../middleware/auth.js';
import { getHousehold, loadHousehold, requireHousehold } from '../middleware/household.js';
import { validate, validQuery } from '../middleware/validate.js';
import { dashboardQuery } from '../schemas/dashboard.js';
import type { ExternalServices } from '../services/index.js';
import type { Meal } from '../services/neis.js';
import { totalPoints } from './chores.js';
import { loadWeather, logExternal, type PartError, type Region } from './external.js';

// GET /api/v1/dashboard?date=YYYY-MM-DD (WU-07, TS §8, PRD 3.1 B)
// 벽 태블릿이 한 번의 요청으로 6칸을 모두 그릴 수 있게 모아서 돌려줘요.
// - date를 빼면 가족 시간대의 오늘. 하루·한 주의 경계는 가족 시간대 0시예요. 한 주는 월~일.
// - DB는 사용자 토큰 클라이언트로 읽어요(RLS). 모든 쿼리에 household_id 조건도 걸어요.
// - 외부 연동(날씨·대기질·구글 캘린더·NEIS 급식)이 실패하면 그 칸만 null(또는 빠짐) + errors에 기록하고 200.
//   DB 읽기 실패는 대시보드 전체 오류(500)예요.

/** 최근 메모 개수 */
export const RECENT_MEMOS = 5;
/** 다가오는 기념일 개수 */
export const UPCOMING_ANNIVERSARIES = 5;
/** 목록(장보기·공용 할 일) 종류별 최대 개수 */
export const LIST_LIMIT = 50;
/** 한 주 앱 일정 최대 개수 */
export const WEEK_EVENTS_LIMIT = 500;

const PART_MESSAGE = {
  calendar: '구글 캘린더를 불러오지 못했어요.',
  school_meal: '급식 정보를 불러오지 못했어요.',
};

type Member = {
  id: string;
  display_name: string;
  color: string;
  role: 'admin' | 'parent' | 'child';
  neis_office_code: string | null;
  neis_school_code: string | null;
  school_name: string | null;
};

type Household = Region & { name: string; recycling_weekdays: number[] };

type DbResult<T> = { data: T[] | null; error: Parameters<typeof mapDbError>[0] | null };

/** DB 결과 → 행 목록 (오류면 던짐) */
function rows<T>(result: DbResult<T>): T[] {
  if (result.error) throw mapDbError(result.error);
  return result.data ?? [];
}

async function loadBase(supabase: SupabaseClient, householdId: string) {
  const [household, members] = await Promise.all([
    supabase
      .from('households')
      .select('name, region_name, latitude, longitude, timezone, recycling_weekdays')
      .eq('id', householdId)
      .maybeSingle(),
    supabase
      .from('household_members')
      .select('id, display_name, color, role, neis_office_code, neis_school_code, school_name')
      .eq('household_id', householdId)
      .order('created_at')
      .order('id'),
  ]);
  if (household.error) throw mapDbError(household.error);
  if (!household.data) throw notFound('가족을 찾을 수 없어요.');
  return { household: household.data as Household, members: rows(members) as Member[] };
}

export function dashboardRouter(services: ExternalServices) {
  const router = Router();

  router.get('/', loadHousehold, requireHousehold, validate({ query: dashboardQuery }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const query = validQuery(req, dashboardQuery);

    const { household, members } = await loadBase(supabase, householdId);
    const timezone = safeTimeZone(household.timezone);
    const date = query.date ?? dateIn(timezone);
    const weekday = isoWeekday(date);
    const week = weekOf(date);
    const weekFrom = startOfDay(week.start, timezone);
    const weekTo = startOfDay(addDays(week.end, 1), timezone);
    const children = members.filter((m) => m.role === 'child');
    const childIds = children.map((c) => c.id);
    const errors: PartError[] = [];

    const byHousehold = <T extends string>(table: string, columns: T) =>
      supabase.from(table).select(columns).eq('household_id', householdId);

    // ---- 외부 연동: 던지지 않게 감싸요 ----
    const weatherP = loadWeather(services, { ...household, timezone });

    const calendarP = services.ical
      .loadHouseholdEvents(supabase, householdId, { from: weekFrom, to: weekTo }, timezone)
      .catch((err: unknown) => {
        logExternal('calendar', err);
        return { events: [], errors: [{ feed_id: null, member_id: null, label: null, message: PART_MESSAGE.calendar }] };
      });

    // 같은 학교 아이가 여럿이면 급식은 한 번만 불러요.
    const schoolMealP = new Map<string, Promise<Meal[] | null>>();
    for (const child of children) {
      if (!child.neis_office_code || !child.neis_school_code) continue;
      const key = `${child.neis_office_code}:${child.neis_school_code}`;
      if (schoolMealP.has(key)) continue;
      schoolMealP.set(
        key,
        services.neis.getMeals(child.neis_office_code, child.neis_school_code, date).then(
          (day) => day.meals,
          (err: unknown) => {
            logExternal('school_meal', err);
            return null;
          },
        ),
      );
    }

    // ---- DB: 한꺼번에 ----
    const iso = (d: Date) => `"${d.toISOString()}"`;
    const [
      appEvents,
      timetable,
      supplies,
      academies,
      chores,
      completions,
      dinner,
      shopping,
      todo,
      memos,
      anniversaries,
      points,
    ] = await Promise.all([
      // 기간과 겹치는 일정 (ical과 같은 규칙: 끝 > 시작 경계, 또는 길이 0인 일정이 기간 안)
      byHousehold('events', 'id, member_id, title, starts_at, ends_at, all_day')
        .lt('starts_at', weekTo.toISOString())
        .or(`ends_at.gt.${iso(weekFrom)},starts_at.gte.${iso(weekFrom)}`)
        .order('starts_at')
        .order('id')
        .limit(WEEK_EVENTS_LIMIT),
      byHousehold('timetable_entries', 'member_id, period, subject').eq('weekday', weekday).order('period'),
      byHousehold('supplies', 'id, member_id, weekday, date, item')
        .or(`weekday.eq.${weekday},date.eq.${date}`)
        .order('created_at')
        .order('id'),
      byHousehold('academy_schedules', 'id, member_id, name, start_time, end_time')
        .eq('weekday', weekday)
        .order('start_time')
        .order('id'),
      byHousehold('chore_templates', 'id, member_id, title, points, weekdays')
        .eq('active', true)
        .contains('weekdays', [weekday])
        .order('created_at')
        .order('id'),
      byHousehold('chore_completions', 'template_id').eq('date', date),
      byHousehold('meals', 'dinner_menu').eq('date', date).maybeSingle(),
      byHousehold('list_items', 'id, title, done')
        .eq('list_type', 'shopping')
        .order('done')
        .order('created_at')
        .order('id')
        .limit(LIST_LIMIT),
      byHousehold('list_items', 'id, title, done')
        .eq('list_type', 'todo')
        .order('done')
        .order('created_at')
        .order('id')
        .limit(LIST_LIMIT),
      byHousehold('memos', 'id, content, author_member_id, created_at')
        .order('created_at', { ascending: false })
        .order('id')
        .limit(RECENT_MEMOS),
      // 기념일은 가족당 많지 않아요. 다음 날짜는 여기서 계산해요(연도 넘어감·2월 29일).
      byHousehold('anniversaries', 'id, title, date, repeats_yearly').order('date').order('id').limit(1000),
      Promise.all(childIds.map((id) => totalPoints(supabase, householdId, id))),
    ]);
    if (dinner.error) throw mapDbError(dinner.error);

    const [weather, calendar] = await Promise.all([weatherP, calendarP]);
    errors.push(...weather.errors);
    for (const e of calendar.errors) {
      errors.push({ part: 'calendar', code: 'EXTERNAL_UNAVAILABLE', message: e.message, feed_id: e.feed_id, label: e.label });
    }
    const mealsBySchool = new Map<string, Meal[] | null>();
    for (const [key, p] of schoolMealP) mealsBySchool.set(key, await p);

    // ---- ② 이번 주 일정: 앱 + 구글 ----
    type WeekEvent = {
      source: 'app' | 'google';
      id: string;
      member_id: string | null;
      title: string;
      starts_at: string;
      ends_at: string;
      all_day: boolean;
      feed_id: string | null;
    };
    const weekEvents: WeekEvent[] = [
      ...rows(appEvents as DbResult<{ id: string; member_id: string | null; title: string; starts_at: string; ends_at: string; all_day: boolean }>).map(
        (e) => ({
          source: 'app' as const,
          id: e.id,
          member_id: e.member_id,
          title: e.title,
          // DB 형식(+00:00)과 iCal 형식(Z)을 같게
          starts_at: new Date(e.starts_at).toISOString(),
          ends_at: new Date(e.ends_at).toISOString(),
          all_day: e.all_day,
          feed_id: null,
        }),
      ),
      ...calendar.events.map((e) => ({
        source: 'google' as const,
        id: `${e.feed_id}:${e.uid}:${e.starts_at}`,
        member_id: e.member_id,
        title: e.title,
        starts_at: e.starts_at,
        ends_at: e.ends_at,
        all_day: e.all_day,
        feed_id: e.feed_id,
      })),
    ].sort(
      (a, b) =>
        a.starts_at.localeCompare(b.starts_at) ||
        Number(b.all_day) - Number(a.all_day) ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    );

    // ---- ③ 아이 존 + ④ 급식 ----
    type Row = Record<string, unknown> & { member_id: string };
    const timetableRows = rows(timetable as DbResult<Row>);
    const supplyRows = rows(supplies as DbResult<Row>);
    const academyRows = rows(academies as DbResult<Row>);
    const choreRows = rows(chores as DbResult<Row & { id: string; title: string; points: number }>);
    const doneIds = new Set(rows(completions as DbResult<{ template_id: string | null }>).map((c) => c.template_id));

    const kids = children.map((child, i) => {
      const key = child.neis_office_code && child.neis_school_code ? `${child.neis_office_code}:${child.neis_school_code}` : null;
      const meals = key ? (mealsBySchool.get(key) ?? null) : null;
      if (key && meals === null) {
        errors.push({ part: 'school_meal', code: 'EXTERNAL_UNAVAILABLE', message: PART_MESSAGE.school_meal, member_id: child.id });
      }
      const mine = <T extends Row>(list: T[]) => list.filter((r) => r.member_id === child.id);
      return {
        member_id: child.id,
        display_name: child.display_name,
        color: child.color,
        school_name: child.school_name,
        timetable: mine(timetableRows).map(({ period, subject }) => ({ period, subject })),
        supplies: mine(supplyRows).map(({ id, item, weekday: wd, date: d }) => ({ id, item, repeats_weekly: wd !== null, date: d })),
        academies: mine(academyRows).map(({ id, name, start_time, end_time }) => ({ id, name, start_time, end_time })),
        chores: mine(choreRows).map(({ id, title, points: p }) => ({ id, title, points: p, done: doneIds.has(id) })),
        total_points: points[i],
        // 학교가 없으면 null, 불러오지 못하면 null(+errors), 급식이 없는 날이면 []
        school_meals: meals,
      };
    });

    // ---- ⑥ 기념일 D-day ----
    const upcoming = rows(anniversaries as DbResult<{ id: string; title: string; date: string; repeats_yearly: boolean }>)
      .flatMap((a) => {
        const next = nextOccurrence(a.date, a.repeats_yearly, date);
        return next ? [{ id: a.id, title: a.title, date: a.date, repeats_yearly: a.repeats_yearly, ...next }] : [];
      })
      .sort((a, b) => a.days_left - b.days_left || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
      .slice(0, UPCOMING_ANNIVERSARIES);

    const recyclingWeekdays = [...(household.recycling_weekdays ?? [])].sort((a, b) => a - b);

    res.json({
      date,
      weekday,
      timezone,
      household: { name: household.name, region_name: household.region_name },
      members: members.map(({ id, display_name, color, role }) => ({ id, display_name, color, role })),
      // ① 날씨
      weather: weather.weather,
      air_quality: weather.air_quality,
      // ② 이번 주 일정
      week: { start: week.start, end: week.end, events: weekEvents },
      // ③ 아이 존 (+ 아이별 급식)
      kids,
      // ④ 저녁 메뉴
      dinner_menu: (dinner.data as { dinner_menu: string } | null)?.dinner_menu ?? null,
      // ⑤ 목록
      lists: { shopping: rows(shopping), todo: rows(todo) },
      // ⑥ 메모·분리수거·기념일
      memos: rows(memos),
      recycling: { today: recyclingWeekdays.includes(weekday), weekdays: recyclingWeekdays },
      anniversaries: upcoming,
      errors,
    });
  });

  return router;
}
