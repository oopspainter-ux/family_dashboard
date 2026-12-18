import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  dateLabel,
  dDayLabel,
  errorsFor,
  formatTemp,
  GRADE_CLASS,
  groupWeek,
  isoWeekday,
  shortTime,
  weekdayLabel,
  zonedParts,
  type DailyWeather,
  type Dashboard,
  type DashboardKid,
  type DashboardMember,
  type ListItem,
  type PartError,
} from '../../lib/dashboard.ts'

// 대시보드 6칸 (PRD 3.1 B). 외부에서 온 글자(구글 일정, 급식)도 React 기본 이스케이프로 글자로만 보여요 (CL S-64).

export const FAILED = '불러오지 못함'

export function Panel({ id, title, className, children }: { id: string; title: string; className?: string; children: ReactNode }) {
  return (
    <section className={`panel ${className ?? ''}`} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="panel-title">
        {title}
      </h2>
      <div className="panel-body">{children}</div>
    </section>
  )
}

// 칸 전체를 불러오지 못했을 때 (백엔드에 연결하지 못함)
export function PanelUnavailable({ loading }: { loading: boolean }) {
  return loading ? <p className="muted">불러오는 중…</p> : <p className="part-error">{FAILED}</p>
}

function PartErrors({ errors }: { errors: PartError[] }) {
  if (errors.length === 0) return null
  return (
    <ul className="part-errors">
      {errors.map((e, i) => (
        <li key={`${e.part}-${e.feed_id ?? e.member_id ?? i}`} className="part-error">
          {e.label ? `${e.label}: ` : ''}
          {FAILED}
          {e.code === 'REGION_NOT_SET' ? ` (${e.message})` : ''}
        </li>
      ))}
    </ul>
  )
}

// ① 시계(초 단위)는 데이터와 상관없이 항상 움직여요.
export function Clock({ timeZone }: { timeZone: string }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  const parts = zonedParts(now, timeZone)
  return (
    <div className="clock">
      <div className="clock-time" aria-label="지금 시각">
        {parts.time}
        <span className="clock-seconds">:{parts.seconds}</span>
      </div>
      <div className="clock-date">{dateLabel(parts.date)}</div>
    </div>
  )
}

export function WeatherPart({ data }: { data: Dashboard }) {
  const { weather, air_quality: air } = data
  const errors = errorsFor(data.errors, ['region', 'weather', 'air_quality'])
  return (
    <div className="weather">
      {weather ? (
        <div className="weather-main">
          <div className="weather-now">
            <span className="weather-temp">{formatTemp(weather.current.temperature)}</span>
            <span className="weather-desc">{weather.current.description}</span>
          </div>
          <DayForecast label="오늘" day={weather.today} />
          {weather.tomorrow && <DayForecast label="내일" day={weather.tomorrow} />}
          {weather.umbrella.needed && <div className="umbrella">☂ 우산 챙기기</div>}
        </div>
      ) : (
        errors.length === 0 && <p className="part-error">날씨 {FAILED}</p>
      )}
      {air && (
        <div className="air">
          <span>
            미세먼지{' '}
            <strong className={air.pm10_grade ? GRADE_CLASS[air.pm10_grade] : ''}>{air.pm10_grade_label ?? '-'}</strong>
          </span>
          <span>
            초미세먼지{' '}
            <strong className={air.pm2_5_grade ? GRADE_CLASS[air.pm2_5_grade] : ''}>{air.pm2_5_grade_label ?? '-'}</strong>
          </span>
        </div>
      )}
      <PartErrors errors={errors.map((e) => ({ ...e, label: e.label ?? partLabel(e.part) }))} />
    </div>
  )
}

// "오늘 비 -2°/6° 비 70%" 한 줄
function DayForecast({ label, day }: { label: string; day: DailyWeather }) {
  return (
    <div className="weather-day">
      <strong className="weather-day-label">{label}</strong> {day.description}{' '}
      <span className="weather-day-temp">
        {formatTemp(day.temperature_min)} / {formatTemp(day.temperature_max)}
      </span>
      {day.precipitation_probability_max !== null && ` · 비 ${day.precipitation_probability_max}%`}
    </div>
  )
}

function partLabel(part: PartError['part']): string {
  switch (part) {
    case 'weather':
    case 'region':
      return '날씨'
    case 'air_quality':
      return '미세먼지'
    case 'calendar':
      return '구글 캘린더'
    case 'school_meal':
      return '급식'
  }
}

function memberMap(members: DashboardMember[]) {
  return new Map(members.map((m) => [m.id, m]))
}

// ② 이번 주 캘린더
export function CalendarPart({ data }: { data: Dashboard }) {
  const days = useMemo(() => groupWeek(data.week, data.timezone), [data.week, data.timezone])
  const members = useMemo(() => memberMap(data.members), [data.members])
  const errors = errorsFor(data.errors, ['calendar'])
  const listRef = useRef<HTMLOListElement>(null)

  // 지난 요일 때문에 오늘이 가려지지 않게, 오늘 줄이 칸 맨 위에 오도록 스크롤해요.
  useEffect(() => {
    const list = listRef.current
    const body = list?.closest('.panel-body')
    const todayRow = list?.querySelector<HTMLElement>('.is-today')
    if (!body || !todayRow) return
    body.scrollTop = todayRow.offsetTop - 4
  }, [data.date, days])

  return (
    <>
      <PartErrors errors={errors.map((e) => ({ ...e, label: e.label ? `구글 캘린더 ${e.label}` : '구글 캘린더' }))} />
      <ol className="week" ref={listRef}>
        {days.map((day) => {
          const [, , d] = day.date.split('-').map(Number)
          const cls = day.date === data.date ? 'week-day is-today' : day.date < data.date ? 'week-day is-past' : 'week-day'
          return (
            <li key={day.date} className={cls}>
              <div className="week-day-label">
                {weekdayLabel(isoWeekday(day.date))} {d}
              </div>
              {day.events.length === 0 ? (
                <div className="week-empty">-</div>
              ) : (
                <ul className="week-events">
                  {day.events.map(({ event, timeLabel }) => {
                    const member = event.member_id ? members.get(event.member_id) : undefined
                    return (
                      <li
                        key={`${event.id}-${day.date}`}
                        className="event"
                        style={{ borderLeftColor: member?.color ?? 'var(--color-family)' }}
                      >
                        <span className="event-time">{timeLabel}</span>
                        <span className="event-title">{event.title}</span>
                        <span className="event-who">{member?.display_name ?? '가족'}</span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
    </>
  )
}

// 체크 버튼 (할 일·목록 공통). aria-pressed로 체크 상태를 알려요.
function CheckButton({
  done,
  busy,
  onToggle,
  children,
  color,
}: {
  done: boolean
  busy: boolean
  onToggle: () => void
  children: ReactNode
  color?: string
}) {
  return (
    <button
      type="button"
      className={`check ${done ? 'is-done' : ''}`}
      aria-pressed={done}
      disabled={busy}
      onClick={onToggle}
      style={color ? { borderColor: color } : undefined}
    >
      <span className="check-box" aria-hidden="true">
        {done ? '✓' : ''}
      </span>
      <span className="check-text">{children}</span>
    </button>
  )
}

// ③ 아이 존
export function KidsPart({
  kids,
  busy,
  onToggleChore,
}: {
  kids: DashboardKid[]
  busy: ReadonlySet<string>
  onToggleChore: (kid: DashboardKid, choreId: string) => void
}) {
  if (kids.length === 0) return <p className="muted">등록된 아이가 없어요.</p>
  return (
    <div className="kids">
      {kids.map((kid) => (
        <article key={kid.member_id} className="kid" style={{ borderColor: kid.color }}>
          <header className="kid-header">
            <span className="kid-name" style={{ color: kid.color }}>
              {kid.display_name}
            </span>
            <span className="kid-points" aria-label={`누적 포인트 ${kid.total_points}점`}>
              ⭐ {kid.total_points}
            </span>
          </header>
          {kid.timetable.length > 0 && (
            <p className="kid-line">
              <strong>시간표</strong> {kid.timetable.map((t) => `${t.period}.${t.subject}`).join('  ')}
            </p>
          )}
          {kid.supplies.length > 0 && (
            <p className="kid-line">
              <strong>준비물</strong> {kid.supplies.map((s) => s.item).join(', ')}
            </p>
          )}
          {kid.academies.length > 0 && (
            <p className="kid-line">
              <strong>학원</strong>{' '}
              {kid.academies.map((a) => `${shortTime(a.start_time)} ${a.name}`).join(', ')}
            </p>
          )}
          {kid.chores.length > 0 && (
            <div className="checks">
              {kid.chores.map((chore) => (
                <CheckButton
                  key={chore.id}
                  done={chore.done}
                  busy={busy.has(chore.id)}
                  color={kid.color}
                  onToggle={() => onToggleChore(kid, chore.id)}
                >
                  {chore.title} <span className="check-points">+{chore.points}</span>
                </CheckButton>
              ))}
            </div>
          )}
        </article>
      ))}
    </div>
  )
}

// ④ 급식·저녁
export function MealsPart({ data }: { data: Dashboard }) {
  const withSchool = data.kids.filter((k) => k.school_name !== null)
  return (
    <div className="meals">
      {withSchool.map((kid) => {
        const failed = data.errors.some((e) => e.part === 'school_meal' && e.member_id === kid.member_id)
        const lunch = kid.school_meals?.find((m) => m.type_code === '2') ?? kid.school_meals?.[0]
        return (
          <div key={kid.member_id} className="meal">
            <div className="meal-label">
              급식 <span className="muted">({kid.display_name})</span>
            </div>
            {failed || kid.school_meals === null ? (
              <div className="part-error">{FAILED}</div>
            ) : !lunch ? (
              <div className="muted">급식 없음</div>
            ) : (
              <div className="meal-dishes">{lunch.dishes.map((d) => d.name).join(', ')}</div>
            )}
          </div>
        )
      })}
      <div className="meal">
        <div className="meal-label">저녁</div>
        {data.dinner_menu ? (
          <div className="meal-dishes">{data.dinner_menu}</div>
        ) : (
          <div className="muted">아직 정하지 않았어요</div>
        )}
      </div>
    </div>
  )
}

// ⑤ 장보기·공용 할 일
export function ListsPart({
  lists,
  busy,
  onToggle,
}: {
  lists: Dashboard['lists']
  busy: ReadonlySet<string>
  onToggle: (item: ListItem) => void
}) {
  const columns: { key: keyof Dashboard['lists']; title: string }[] = [
    { key: 'shopping', title: '장보기' },
    { key: 'todo', title: '할 일' },
  ]
  return (
    <div className="lists">
      {columns.map(({ key, title }) => (
        <div key={key} className="list-column">
          <h3 className="list-title">{title}</h3>
          {lists[key].length === 0 ? (
            <p className="muted">없어요</p>
          ) : (
            <div className="checks">
              {lists[key].map((item) => (
                <CheckButton key={item.id} done={item.done} busy={busy.has(item.id)} onToggle={() => onToggle(item)}>
                  {item.title}
                </CheckButton>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

const RECYCLING_DAYS = ['', '월', '화', '수', '목', '금', '토', '일']

// ⑥ 메모·분리수거·기념일
export function LifePart({ data }: { data: Dashboard }) {
  const members = memberMap(data.members)
  const { recycling } = data
  return (
    <div className="life">
      <div className="life-memos">
        <h3 className="list-title">메모</h3>
        {data.memos.length === 0 ? (
          <p className="muted">메모가 없어요</p>
        ) : (
          <ul className="memos">
            {data.memos.map((memo) => {
              const author = memo.author_member_id ? members.get(memo.author_member_id) : undefined
              return (
                <li key={memo.id} className="memo" style={{ borderLeftColor: author?.color ?? 'var(--color-family)' }}>
                  <span className="memo-text">{memo.content}</span>
                  {author && <span className="memo-author">{author.display_name}</span>}
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <div className="life-anniversaries">
        <h3 className="list-title">기념일</h3>
        {data.anniversaries.length === 0 ? (
          <p className="muted">다가오는 기념일이 없어요</p>
        ) : (
          <ul className="anniversaries">
            {data.anniversaries.map((a) => (
              <li key={a.id} className={a.days_left === 0 ? 'is-today' : ''}>
                <span className="dday">{dDayLabel(a.days_left)}</span> {a.title}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="life-recycling">
        <h3 className="list-title">분리수거</h3>
        <div className={`recycling ${recycling.today ? 'is-today' : ''}`}>
          {recycling.today ? (
            <strong>♻ 오늘은 분리수거 날!</strong>
          ) : recycling.weekdays.length > 0 ? (
            <span>♻ {recycling.weekdays.map((d) => RECYCLING_DAYS[d]).join('·')}요일</span>
          ) : (
            <span className="muted">♻ 요일 미설정</span>
          )}
        </div>
      </div>
    </div>
  )
}
