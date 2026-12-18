import { addDays, isoWeekday, weekdayLabel, zonedParts } from './dashboard.ts'

// 관리 화면(WU-11) 응답 모양. 필드 이름은 DB 컬럼 이름 그대로예요 (WU-05 인계 메모 "API 요약").

export interface FullMember {
  id: string
  display_name: string
  color: string
  role: 'admin' | 'parent' | 'child'
  neis_office_code: string | null
  neis_school_code: string | null
  school_name: string | null
}

export interface AppEvent {
  id: string
  member_id: string | null
  title: string
  starts_at: string
  ends_at: string
  all_day: boolean
}

export interface TimetableEntry {
  id: string
  member_id: string
  weekday: number
  period: number
  subject: string
}

export interface Supply {
  id: string
  member_id: string
  weekday: number | null
  date: string | null
  item: string
}

export interface Academy {
  id: string
  member_id: string
  name: string
  weekday: number
  start_time: string
  end_time: string
}

export interface Chore {
  id: string
  member_id: string
  title: string
  points: number
  weekdays: number[]
  active: boolean
}

export interface Meal {
  id: string
  date: string
  dinner_menu: string
}

export interface School {
  neis_office_code: string
  neis_school_code: string
  school_name: string
  office_name: string | null
  school_kind: string | null
  address: string | null
}

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const

/** [1,2,3,4,5] → "월~금", [1..7] → "매일", [6,7] → "토·일" */
export function weekdaysLabel(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  if (sorted.length === 7) return '매일'
  if (sorted.join(',') === '1,2,3,4,5') return '월~금'
  return sorted.map(weekdayLabel).join('·')
}

/**
 * 가족 시간대의 "날짜 + 시각"을 실제 순간(ISO, UTC)으로 바꿔요.
 * 예) ('2026-12-18', '09:00', 'Asia/Seoul') → '2026-12-18T00:00:00.000Z'
 * 서머타임이 있는 시간대도 맞추려고 오프셋을 두 번 확인해요.
 */
export function zonedToIso(date: string, time: string, timeZone: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const wall = Date.UTC(y, m - 1, d, hh, mm)
  const offsetAt = (instant: number) => {
    const p = zonedParts(new Date(instant), timeZone)
    const [py, pm, pd] = p.date.split('-').map(Number)
    const [ph, pmin] = p.time.split(':').map(Number)
    return Date.UTC(py, pm - 1, pd, ph, pmin, Number(p.seconds)) - instant
  }
  let instant = wall - offsetAt(wall)
  instant = wall - offsetAt(instant)
  return new Date(instant).toISOString()
}

/** 일정 입력 칸 값 (가족 시간대 기준) */
export interface EventFormValue {
  title: string
  member_id: string // '' = 가족 전체
  all_day: boolean
  start_date: string
  start_time: string
  end_date: string
  end_time: string
}

/** 저장된 일정 → 입력 칸 값. 종일 일정의 끝(다음 날 0시)은 그 전날로 보여 줘요. */
export function eventToForm(event: AppEvent, timeZone: string): EventFormValue {
  const start = zonedParts(new Date(event.starts_at), timeZone)
  const end = zonedParts(new Date(event.ends_at), timeZone)
  let endDate = end.date
  if (event.all_day && end.time === '00:00' && end.date > start.date) endDate = addDays(end.date, -1)
  return {
    title: event.title,
    member_id: event.member_id ?? '',
    all_day: event.all_day,
    start_date: start.date,
    start_time: event.all_day ? '09:00' : start.time,
    end_date: endDate,
    end_time: event.all_day ? '10:00' : end.time,
  }
}

/**
 * 입력 칸 값 → API 본문. 종일 일정은 시작일 0시 ~ (끝 날짜 다음 날) 0시로 저장해요
 * (대시보드가 끝 시각을 포함하지 않고 계산해요).
 * 화면에서 먼저 확인할 수 있는 문제는 오류 문구로 돌려줘요.
 */
export function formToEventBody(
  value: EventFormValue,
  timeZone: string,
): { ok: true; body: { title: string; member_id: string | null; all_day: boolean; starts_at: string; ends_at: string } } | { ok: false; message: string } {
  if (!value.start_date) return { ok: false, message: '시작 날짜를 골라 주세요.' }
  const endDate = value.end_date || value.start_date
  if (endDate < value.start_date) return { ok: false, message: '끝나는 날짜는 시작 날짜보다 빠를 수 없어요.' }
  let starts_at: string
  let ends_at: string
  if (value.all_day) {
    starts_at = zonedToIso(value.start_date, '00:00', timeZone)
    ends_at = zonedToIso(addDays(endDate, 1), '00:00', timeZone)
  } else {
    if (!value.start_time || !value.end_time) return { ok: false, message: '시작·끝 시간을 정해 주세요.' }
    starts_at = zonedToIso(value.start_date, value.start_time, timeZone)
    ends_at = zonedToIso(endDate, value.end_time, timeZone)
  }
  return {
    ok: true,
    body: { title: value.title, member_id: value.member_id || null, all_day: value.all_day, starts_at, ends_at },
  }
}

/** 일정 목록에 보여 줄 때: "12월 18일 (금) 09:00 ~ 10:00", "12월 24일 (목) ~ 12월 25일 (금) 종일" */
export function eventWhenLabel(event: AppEvent, timeZone: string, dateLabel: (d: string) => string): string {
  const v = eventToForm(event, timeZone)
  if (v.all_day) {
    return v.end_date > v.start_date ? `${dateLabel(v.start_date)} ~ ${dateLabel(v.end_date)} 종일` : `${dateLabel(v.start_date)} 종일`
  }
  const end = v.end_date === v.start_date ? v.end_time : `${dateLabel(v.end_date)} ${v.end_time}`
  return `${dateLabel(v.start_date)} ${v.start_time} ~ ${end}`
}

/** 이번 주 월요일 (YYYY-MM-DD) */
export function mondayOf(date: string): string {
  return addDays(date, 1 - isoWeekday(date))
}

// ---------------------------------------------------------------- 관리 화면 2 (WU-12)

export interface ListItem {
  id: string
  list_type: 'shopping' | 'todo'
  title: string
  done: boolean
  created_at: string
}

export interface Memo {
  id: string
  content: string
  author_member_id: string | null
  created_at: string
}

export interface Anniversary {
  id: string
  title: string
  date: string
  repeats_yearly: boolean
}

/** GET/PATCH /household 응답 */
export interface HouseholdSettings {
  id: string
  name: string
  region_name: string | null
  latitude: number | null
  longitude: number | null
  timezone: string
  recycling_weekdays: number[]
  slideshow_idle_minutes: number
  slideshow_night_start: string | null
  slideshow_night_end: string | null
}

/** GET /geocode 결과 하나 */
export interface GeoResult {
  name: string
  label: string
  admin1: string | null
  admin2: string | null
  country: string | null
  country_code: string | null
  latitude: number
  longitude: number
  timezone: string | null
}

/** GET /calendar-feeds (주소는 서버가 가려서 줘요) */
export interface CalendarFeed {
  id: string
  member_id: string
  label: string
  ical_url_masked: string
  last_fetched_at: string | null
  last_error: string | null
  created_at: string
}

export const ROLE_LABELS: Record<FullMember['role'], string> = { admin: '관리자', parent: '보호자', child: '아이' }

/**
 * 탈퇴하면 가족이 어떻게 되는지 (서버 services/admin.deleteAccount와 같은 규칙, TS §6.5)
 * - left: 보호자가 나감
 * - transferred: 관리자가 나가고 가장 먼저 합류한 보호자가 관리자가 됨
 * - household_deleted: 남는 보호자가 없어 가족 전체가 지워짐
 */
export function leaveOutcome(
  me: Pick<FullMember, 'id' | 'role'>,
  members: Pick<FullMember, 'id' | 'role' | 'display_name'>[],
): { kind: 'left' } | { kind: 'transferred'; to: string } | { kind: 'household_deleted' } {
  const others = members.filter((m) => m.id !== me.id && m.role !== 'child')
  if (me.role !== 'admin') return { kind: 'left' }
  if (others.length === 0) return { kind: 'household_deleted' }
  const otherAdmin = others.find((m) => m.role === 'admin')
  return { kind: 'transferred', to: (otherAdmin ?? others[0]).display_name }
}
