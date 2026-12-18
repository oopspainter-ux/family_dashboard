// 대시보드 응답 모양과 화면용 계산 (WU-07 인계 메모 "응답 모양").
// 날짜·시각은 모두 가족 시간대(기본 Asia/Seoul, PRD 4.2) 기준으로 보여 줘요.

export type AirGrade = 'good' | 'moderate' | 'bad' | 'very_bad'

export interface DailyWeather {
  date: string
  temperature_max: number | null
  temperature_min: number | null
  precipitation_probability_max: number | null
  precipitation_sum: number | null
  weather_code: number | null
  condition: string
  description: string
}

export interface DashboardWeather {
  observed_at: string
  current: {
    temperature: number | null
    apparent_temperature: number | null
    precipitation: number | null
    weather_code: number | null
    condition: string
    description: string
  }
  today: DailyWeather
  // 내일 예보 (PRD B-1). 외부 응답에 없으면 null
  tomorrow: DailyWeather | null
  umbrella: { needed: boolean; reason: string | null }
}

export interface DashboardAirQuality {
  observed_at: string
  pm10: number | null
  pm2_5: number | null
  pm10_grade: AirGrade | null
  pm2_5_grade: AirGrade | null
  pm10_grade_label: string | null
  pm2_5_grade_label: string | null
  /** 에어코리아 측정소 이름 (PRD Q-11) */
  station_name: string | null
}

export interface DashboardMember {
  id: string
  display_name: string
  color: string
  role: 'admin' | 'parent' | 'child'
}

export interface DashboardEvent {
  source: 'app' | 'google'
  id: string
  member_id: string | null
  title: string
  starts_at: string
  ends_at: string
  all_day: boolean
  feed_id: string | null
}

export interface SchoolMeal {
  type_code: string
  type_name: string
  dishes: { name: string; allergens: number[] }[]
  calories: string | null
}

export interface KidChore {
  id: string
  title: string
  points: number
  done: boolean
}

export interface DashboardKid {
  member_id: string
  display_name: string
  color: string
  school_name: string | null
  timetable: { period: number; subject: string }[]
  supplies: { id: string; item: string; repeats_weekly: boolean; date: string | null }[]
  academies: { id: string; name: string; start_time: string; end_time: string | null }[]
  chores: KidChore[]
  total_points: number
  school_meals: SchoolMeal[] | null
}

export interface ListItem {
  id: string
  title: string
  done: boolean
}

export interface DashboardMemo {
  id: string
  content: string
  author_member_id: string | null
  created_at: string
}

export interface DashboardAnniversary {
  id: string
  title: string
  date: string
  repeats_yearly: boolean
  next_date: string
  days_left: number
}

export type PartName = 'region' | 'weather' | 'air_quality' | 'calendar' | 'school_meal'

export interface PartError {
  part: PartName
  code: string
  message: string
  member_id?: string
  feed_id?: string
  label?: string
}

export interface Dashboard {
  date: string
  weekday: number
  timezone: string
  household: { name: string; region_name: string | null }
  members: DashboardMember[]
  weather: DashboardWeather | null
  air_quality: DashboardAirQuality | null
  week: { start: string; end: string; events: DashboardEvent[] }
  kids: DashboardKid[]
  dinner_menu: string | null
  lists: { shopping: ListItem[]; todo: ListItem[] }
  memos: DashboardMemo[]
  anniversaries: DashboardAnniversary[]
  errors: PartError[]
}

// 응답이 대시보드 모양인지 가볍게 확인해요. 모양이 다르면 화면을 그리지 않고 오류로 다뤄요.
export function isDashboard(value: unknown): value is Dashboard {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    typeof v.date === 'string' &&
    typeof v.timezone === 'string' &&
    !!v.week &&
    Array.isArray((v.week as Record<string, unknown>).events) &&
    Array.isArray(v.kids) &&
    Array.isArray(v.members) &&
    !!v.lists &&
    Array.isArray(v.memos) &&
    Array.isArray(v.anniversaries) &&
    Array.isArray(v.errors)
  )
}

export const DEFAULT_TIMEZONE = 'Asia/Seoul'

function safeTimeZone(timeZone: string | undefined): string {
  if (!timeZone) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return timeZone
  } catch {
    return DEFAULT_TIMEZONE
  }
}

// 시간대 기준 그 순간의 날짜(YYYY-MM-DD)와 시각(HH:MM).
export function zonedParts(instant: Date, timeZone?: string): { date: string; time: string; seconds: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
    seconds: get('second'),
  }
}

export function todayIn(timeZone: string | undefined, now: Date = new Date()): string {
  return zonedParts(now, timeZone).date
}

// ?date= 값 확인: YYYY-MM-DD 형식이고 실제로 있는 날짜만 받아요.
export function parseFixedDate(value: string | null): { ok: true; date: string | null } | { ok: false } {
  if (value === null || value === '') return { ok: true, date: null }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return { ok: false }
  const [y, m, d] = value.split('-').map(Number)
  const check = new Date(Date.UTC(y, m - 1, d))
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return { ok: false }
  return { ok: true, date: value }
}

// 날짜 문자열 계산 (시간대와 상관없이 달력 날짜만 다뤄요)
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return t.toISOString().slice(0, 10)
}

const WEEKDAY_SHORT = ['일', '월', '화', '수', '목', '금', '토']

// ISO 요일(1=월 ~ 7=일)
export function isoWeekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return day === 0 ? 7 : day
}

export function weekdayLabel(isoDay: number): string {
  return WEEKDAY_SHORT[isoDay % 7]
}

// "12월 18일 (금)"
export function dateLabel(date: string): string {
  const [, m, d] = date.split('-').map(Number)
  return `${m}월 ${d}일 (${weekdayLabel(isoWeekday(date))})`
}

// "15:00:00" → "15:00"
export function shortTime(time: string | null): string {
  return time ? time.slice(0, 5) : ''
}

export interface DayEvent {
  event: DashboardEvent
  // 그날 보여 줄 시각 안내: "종일", "09:00", "이어짐"
  timeLabel: string
}

export interface WeekDay {
  date: string
  events: DayEvent[]
}

// 이번 주(start~end) 날마다 걸치는 일정 목록. 여러 날 일정은 걸치는 날마다 보여요.
// 끝 시각은 포함하지 않아요(종일 일정의 끝은 다음 날 0시). 길이 0인 일정은 시작한 날에만.
export function groupWeek(week: Dashboard['week'], timeZone: string): WeekDay[] {
  const days: WeekDay[] = []
  for (let date = week.start; date <= week.end; date = addDays(date, 1)) days.push({ date, events: [] })

  for (const event of week.events) {
    const start = zonedParts(new Date(event.starts_at), timeZone)
    const end = zonedParts(new Date(event.ends_at), timeZone)
    const zeroLength = event.starts_at === event.ends_at || new Date(event.starts_at) >= new Date(event.ends_at)
    for (const day of days) {
      const startsBeforeEnd = start.date <= day.date
      const endsAfterDayStart = end.date > day.date || (end.date === day.date && end.time !== '00:00')
      const covers = zeroLength ? start.date === day.date : startsBeforeEnd && endsAfterDayStart
      if (!covers) continue
      const timeLabel = event.all_day ? '종일' : start.date === day.date ? start.time : '이어짐'
      day.events.push({ event, timeLabel })
    }
  }

  for (const day of days) {
    // 종일·이어짐 먼저, 그다음 시작 시각 순
    day.events.sort((a, b) => {
      const rank = (e: DayEvent) => (e.timeLabel === '종일' || e.timeLabel === '이어짐' ? 0 : 1)
      return rank(a) - rank(b) || a.timeLabel.localeCompare(b.timeLabel) || a.event.title.localeCompare(b.event.title)
    })
  }
  return days
}

export function dDayLabel(daysLeft: number): string {
  return daysLeft === 0 ? 'D-DAY' : `D-${daysLeft}`
}

export function errorsFor(errors: PartError[], parts: PartName[]): PartError[] {
  return errors.filter((e) => parts.includes(e.part))
}

export function formatTemp(value: number | null): string {
  return value === null ? '-' : `${Math.round(value)}°`
}

export const GRADE_CLASS: Record<AirGrade, string> = {
  good: 'grade-good',
  moderate: 'grade-moderate',
  bad: 'grade-bad',
  very_bad: 'grade-very-bad',
}
