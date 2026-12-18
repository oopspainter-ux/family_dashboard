import { describe, expect, it } from 'vitest'
import { addDays, dateLabel, dDayLabel, groupWeek, isDashboard, parseFixedDate, todayIn, type DashboardEvent } from './dashboard.ts'

const TZ = 'Asia/Seoul'

function ev(id: string, starts_at: string, ends_at: string, all_day = false): DashboardEvent {
  return { source: 'app', id, member_id: null, title: id, starts_at, ends_at, all_day, feed_id: null }
}

function daysOf(events: DashboardEvent[]) {
  const week = groupWeek({ start: '2026-12-14', end: '2026-12-20', events }, TZ)
  const result: Record<string, string[]> = {}
  for (const day of week) for (const { event, timeLabel } of day.events) (result[event.id] ??= []).push(`${day.date.slice(8)} ${timeLabel}`)
  return result
}

describe('날짜 도우미', () => {
  it('가족 시간대의 오늘: 서울 자정 직전·직후', () => {
    expect(todayIn(TZ, new Date('2026-12-18T14:59:59Z'))).toBe('2026-12-18')
    expect(todayIn(TZ, new Date('2026-12-18T15:00:00Z'))).toBe('2026-12-19')
    expect(todayIn('Not/AZone', new Date('2026-12-18T15:00:00Z'))).toBe('2026-12-19') // 모르는 시간대는 서울
  })

  it('?date= 확인', () => {
    expect(parseFixedDate(null)).toEqual({ ok: true, date: null })
    expect(parseFixedDate('')).toEqual({ ok: true, date: null })
    expect(parseFixedDate('2026-12-18')).toEqual({ ok: true, date: '2026-12-18' })
    expect(parseFixedDate('2028-02-29')).toEqual({ ok: true, date: '2028-02-29' })
    for (const bad of ['2026-02-29', '2026-1-01', '2026-12-18T00:00', '../x', '2026-00-10']) {
      expect(parseFixedDate(bad)).toEqual({ ok: false })
    }
  })

  it('날짜 계산과 표시', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(dateLabel('2026-12-18')).toBe('12월 18일 (금)')
    expect(dateLabel('2026-12-20')).toBe('12월 20일 (일)')
    expect(dDayLabel(0)).toBe('D-DAY')
    expect(dDayLabel(12)).toBe('D-12')
  })

  it('대시보드 모양 확인', () => {
    expect(isDashboard(null)).toBe(false)
    expect(isDashboard({ date: '2026-12-18' })).toBe(false)
  })
})

describe('이번 주 일정 나누기', () => {
  it('시각 일정은 서울 시각으로, 종일 일정은 끝 날짜를 빼고', () => {
    expect(
      daysOf([
        ev('morning', '2026-12-17T23:30:00Z', '2026-12-18T00:30:00Z'), // 서울 18일 08:30
        ev('trip', '2026-12-16T15:00:00Z', '2026-12-18T15:00:00Z', true), // 17~18일 종일
      ]),
    ).toEqual({ morning: ['18 08:30'], trip: ['17 종일', '18 종일'] })
  })

  it('밤을 넘기는 일정은 다음 날 "이어짐", 0시에 끝나면 다음 날에 안 보여요', () => {
    expect(
      daysOf([
        ev('night', '2026-12-15T13:00:00Z', '2026-12-15T17:00:00Z'), // 15일 22:00 ~ 16일 02:00
        ev('toMidnight', '2026-12-15T13:00:00Z', '2026-12-15T15:00:00Z'), // 15일 22:00 ~ 16일 00:00
      ]),
    ).toEqual({ night: ['15 22:00', '16 이어짐'], toMidnight: ['15 22:00'] })
  })

  it('주 경계: 지난주에서 이어진 일정, 월요일 0시 길이 0 일정', () => {
    expect(
      daysOf([
        ev('fromLastWeek', '2026-12-12T01:00:00Z', '2026-12-14T00:00:00Z'), // ~ 월 09:00
        ev('zero', '2026-12-13T15:00:00Z', '2026-12-13T15:00:00Z'), // 월 00:00
      ]),
    ).toEqual({ fromLastWeek: ['14 이어짐'], zero: ['14 00:00'] })
  })

  it('하루 안에서는 종일·이어짐 먼저, 그다음 시각 순', () => {
    const week = groupWeek(
      {
        start: '2026-12-14',
        end: '2026-12-20',
        events: [
          ev('b', '2026-12-18T05:00:00Z', '2026-12-18T06:00:00Z'),
          ev('a', '2026-12-18T01:00:00Z', '2026-12-18T02:00:00Z'),
          ev('all', '2026-12-17T15:00:00Z', '2026-12-18T15:00:00Z', true),
        ],
      },
      TZ,
    )
    expect(week[4].events.map((e) => e.event.id)).toEqual(['all', 'a', 'b'])
  })
})
