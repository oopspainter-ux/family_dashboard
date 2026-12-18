import { describe, expect, it } from 'vitest'
import { ApiError, describeError } from './api.ts'
import { dateLabel } from './dashboard.ts'
import { eventToForm, eventWhenLabel, formToEventBody, mondayOf, weekdaysLabel, zonedToIso, type AppEvent } from './manage.ts'

describe('zonedToIso', () => {
  it('가족 시간대의 벽시계 시각을 실제 순간으로 바꿔요', () => {
    expect(zonedToIso('2026-12-18', '09:00', 'Asia/Seoul')).toBe('2026-12-18T00:00:00.000Z')
    expect(zonedToIso('2026-12-18', '00:00', 'Asia/Seoul')).toBe('2026-12-17T15:00:00.000Z')
    // 서머타임: 뉴욕 7월은 UTC-4, 1월은 UTC-5
    expect(zonedToIso('2026-07-01', '09:00', 'America/New_York')).toBe('2026-07-01T13:00:00.000Z')
    expect(zonedToIso('2026-01-05', '09:00', 'America/New_York')).toBe('2026-01-05T14:00:00.000Z')
  })
})

describe('일정 입력 칸 ↔ API', () => {
  const allDay: AppEvent = {
    id: 'e',
    member_id: null,
    title: '여행',
    starts_at: '2026-12-23T15:00:00Z',
    ends_at: '2026-12-25T15:00:00Z',
    all_day: true,
  }

  it('종일 일정의 끝(다음 날 0시)은 그 전날로 보여 주고, 저장하면 원래 값으로 돌아와요', () => {
    const form = eventToForm(allDay, 'Asia/Seoul')
    expect(form).toMatchObject({ all_day: true, start_date: '2026-12-24', end_date: '2026-12-25', member_id: '' })
    const back = formToEventBody(form, 'Asia/Seoul')
    expect(back).toEqual({
      ok: true,
      body: { title: '여행', member_id: null, all_day: true, starts_at: '2026-12-23T15:00:00.000Z', ends_at: '2026-12-25T15:00:00.000Z' },
    })
    expect(eventWhenLabel(allDay, 'Asia/Seoul', dateLabel)).toBe('12월 24일 (목) ~ 12월 25일 (금) 종일')
  })

  it('끝 날짜가 시작보다 빠르면 보내기 전에 알려 줘요', () => {
    const r = formToEventBody(
      { title: 'x', member_id: '', all_day: false, start_date: '2026-12-20', start_time: '09:00', end_date: '2026-12-19', end_time: '10:00' },
      'Asia/Seoul',
    )
    expect(r).toEqual({ ok: false, message: '끝나는 날짜는 시작 날짜보다 빠를 수 없어요.' })
  })

  it('여러 날에 걸친 시간 일정은 끝 날짜도 보여 줘요', () => {
    const e: AppEvent = { ...allDay, all_day: false, starts_at: '2026-12-18T10:00:00Z', ends_at: '2026-12-19T01:00:00Z' }
    expect(eventWhenLabel(e, 'Asia/Seoul', dateLabel)).toBe('12월 18일 (금) 19:00 ~ 12월 19일 (토) 10:00')
  })
})

describe('보조 함수', () => {
  it('요일 목록 표시', () => {
    expect(weekdaysLabel([1, 2, 3, 4, 5, 6, 7])).toBe('매일')
    expect(weekdaysLabel([5, 1, 2, 3, 4])).toBe('월~금')
    expect(weekdaysLabel([6, 7])).toBe('토·일')
  })

  it('이번 주 월요일', () => {
    expect(mondayOf('2026-12-18')).toBe('2026-12-14')
    expect(mondayOf('2026-12-20')).toBe('2026-12-14')
    expect(mondayOf('2026-12-21')).toBe('2026-12-21')
  })

  it('서버 오류의 칸별 이유를 붙이고, 영어 기본 문구는 칸 이름 안내로 바꿔요', () => {
    const err = new ApiError(400, 'VALIDATION_ERROR', '입력값을 확인해 주세요.', [
      { path: 'title', message: '일정 제목은(는) 100자까지예요.' },
      { path: 'points', message: 'Too big: expected number to be <=100' },
      { path: 'weekdays.0', message: 'Invalid input' },
    ])
    expect(describeError(err, { points: '포인트', weekdays: '요일' })).toBe(
      '입력값을 확인해 주세요. 일정 제목은(는) 100자까지예요. 포인트을(를) 확인해 주세요. 요일을(를) 확인해 주세요.',
    )
    expect(describeError(new ApiError(409, 'CONFLICT', '이미 있어요.'))).toBe('이미 있어요.')
    expect(describeError(new Error('boom'))).toBe('잠시 문제가 생겼어요. 다시 시도해 주세요.')
  })
})
