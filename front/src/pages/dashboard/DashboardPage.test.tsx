import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '../../auth/authContext.ts'
import type { Dashboard } from '../../lib/dashboard.ts'
import { supabase } from '../../lib/supabase.ts'
import { fakeSession, type FakeChannel } from '../../test/supabaseMock.ts'
import DashboardPage from './DashboardPage.tsx'
import { CHANGE_DELAY_MS, RETRY_BASE_MS } from '../../lib/realtime.ts'
import { DATE_CHECK_INTERVAL_MS, REFRESH_INTERVAL_MS } from './useDashboard.ts'

type MockedSupabase = typeof supabase & {
  __setSession: (s: ReturnType<typeof fakeSession> | null) => void
  __channels: FakeChannel[]
}
const mock = supabase as unknown as MockedSupabase

// seed.sql "우리 가족"을 2026-12-18(금)로 옮긴 모양 (WU-07 스냅숏과 같은 구조, 줄인 것)
function sample(date = '2026-12-18'): Dashboard {
  return {
    date,
    weekday: 5,
    timezone: 'Asia/Seoul',
    household: { name: '우리 가족', region_name: '인천광역시 연수구 송도3동' },
    members: [
      { id: 'm-mom', display_name: '엄마', color: '#E8590C', role: 'admin' },
      { id: 'm-kid1', display_name: '첫째', color: '#2F9E44', role: 'child' },
      { id: 'm-kid2', display_name: '둘째', color: '#AE3EC9', role: 'child' },
    ],
    weather: {
      observed_at: '2026-12-18T08:00',
      current: { temperature: 2.5, apparent_temperature: -1.2, precipitation: 0, weather_code: 3, condition: 'cloudy', description: '흐림' },
      today: {
        date: '2026-12-18',
        temperature_max: 6.1,
        temperature_min: -1.8,
        precipitation_probability_max: 70,
        precipitation_sum: 3.4,
        weather_code: 61,
        condition: 'rain',
        description: '비',
      },
      tomorrow: {
        date: '2026-12-19',
        temperature_max: 4.2,
        temperature_min: -4.3,
        precipitation_probability_max: 10,
        precipitation_sum: 0,
        weather_code: 1,
        condition: 'clear',
        description: '대체로 맑음',
      },
      umbrella: { needed: true, reason: '강수 확률 70%' },
    },
    air_quality: {
      observed_at: '2026-12-18T08:00',
      pm10: 42,
      pm2_5: 38,
      pm10_grade: 'moderate',
      pm2_5_grade: 'bad',
      pm10_grade_label: '보통',
      pm2_5_grade_label: '나쁨',
      station_name: '송도',
    },
    week: {
      start: '2026-12-14',
      end: '2026-12-20',
      events: [
        { source: 'app', id: 'e1', member_id: 'm-mom', title: '엄마 출장', starts_at: '2026-12-16T15:00:00.000Z', ends_at: '2026-12-18T15:00:00.000Z', all_day: true, feed_id: null },
        { source: 'app', id: 'e2', member_id: null, title: '가족 저녁', starts_at: '2026-12-18T10:00:00.000Z', ends_at: '2026-12-18T11:00:00.000Z', all_day: false, feed_id: null },
        { source: 'google', id: 'f1:x', member_id: 'm-mom', title: '<b>구글</b> 회의', starts_at: '2026-12-15T01:00:00.000Z', ends_at: '2026-12-15T02:00:00.000Z', all_day: false, feed_id: 'f1' },
      ],
    },
    kids: [
      {
        member_id: 'm-kid1',
        display_name: '첫째',
        color: '#2F9E44',
        school_name: '인천송명초등학교',
        timetable: [
          { period: 1, subject: '영어' },
          { period: 2, subject: '미술' },
        ],
        supplies: [{ id: 's1', item: '체육복', repeats_weekly: true, date: null }],
        academies: [{ id: 'a1', name: '피아노', start_time: '15:00:00', end_time: '16:00:00' }],
        chores: [
          { id: 'c1', title: '양치하기', points: 1, done: true },
          { id: 'c2', title: '책 30분 읽기', points: 3, done: false },
        ],
        total_points: 4,
        school_meals: [
          {
            type_code: '2',
            type_name: '중식',
            calories: '994.4 Kcal',
            dishes: [
              { name: '된장찌개', allergens: [5, 6] },
              { name: '<script>alert(1)</script>', allergens: [] },
            ],
          },
        ],
      },
      {
        member_id: 'm-kid2',
        display_name: '둘째',
        color: '#AE3EC9',
        school_name: null,
        timetable: [],
        supplies: [],
        academies: [],
        chores: [{ id: 'c3', title: '장난감 정리', points: 2, done: false }],
        total_points: 6,
        school_meals: null,
      },
    ],
    dinner_menu: '불고기, 된장국',
    lists: {
      shopping: [
        { id: 'l1', title: '우유', done: false },
        { id: 'l2', title: '사과', done: true },
      ],
      todo: [{ id: 'l3', title: '가스 점검 신청', done: false }],
    },
    memos: [{ id: 'n1', content: '현관 전구 갈았어요.', author_member_id: 'm-mom', created_at: '2026-12-17T22:30:00+00:00' }],
    anniversaries: [
      { id: 'd1', title: '우리 집 이사한 날', date: '2022-12-18', repeats_yearly: true, next_date: '2026-12-18', days_left: 0 },
      { id: 'd2', title: '가족 여행', date: '2026-12-23', repeats_yearly: false, next_date: '2026-12-23', days_left: 5 },
    ],
    errors: [],
  }
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const auth: AuthContextValue = {
  session: fakeSession(),
  meState: {
    status: 'ready',
    me: {
      user: { id: 'user-1', email: 'parent@example.com' },
      household: { id: 'h-1', name: '우리 가족', timezone: 'Asia/Seoul' },
      member: { id: 'm-mom', display_name: '엄마', color: '#E8590C', role: 'admin' },
    },
  },
  reloadMe: async () => undefined,
  signOut: async () => undefined,
}

function renderAt(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthContext.Provider value={auth}>
        <DashboardPage />
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

let fetchMock: ReturnType<typeof vi.fn>
const dashboardCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/dashboard'))
const panel = (name: string) => screen.getByRole('region', { name })

beforeEach(() => {
  mock.__setSession(fakeSession())
  fetchMock = vi.fn(async (url: string) => {
    const date = new URL(url).searchParams.get('date') ?? '2026-12-18'
    return jsonResponse(200, sample(date))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('대시보드 6칸', () => {
  it('샘플 가족 데이터로 6칸을 모두 그려요', async () => {
    renderAt('/?date=2026-12-18')
    await screen.findByText('불고기, 된장국')

    for (const name of ['시계·날씨', '이번 주 일정', '아이 존', '오늘 급식·저녁', '장보기·할 일', '메모·기념일']) {
      expect(panel(name)).toBeTruthy()
    }
    // ① 시계·날씨·미세먼지·우산
    const clock = panel('시계·날씨')
    expect(within(clock).getByLabelText('지금 시각').textContent).toMatch(/^\d{2}:\d{2}:\d{2}$/)
    expect(within(clock).getByText('3°')).toBeTruthy()
    expect(within(clock).getByText('흐림')).toBeTruthy()
    expect(within(clock).getByText('☂ 우산 챙기기')).toBeTruthy()
    // 오늘·내일 날씨 (PRD B-1)
    expect(within(clock).getByText('오늘').parentElement?.textContent).toBe('오늘 비 -2° / 6° · 비 70%')
    expect(within(clock).getByText('내일').parentElement?.textContent).toBe('내일 대체로 맑음 -4° / 4° · 비 10%')
    expect(within(clock).getByText('나쁨').className).toBe('grade-bad')
    expect(within(clock).getByText('송도 측정소')).toBeTruthy()
    // ② 이번 주: 월~일 7줄, 여러 날 종일 일정은 걸친 날마다, 가족 전체는 "가족"
    const week = panel('이번 주 일정')
    expect(within(week).getAllByRole('listitem').filter((li) => li.classList.contains('week-day'))).toHaveLength(7)
    expect(within(week).getAllByText('엄마 출장')).toHaveLength(2) // 17일(목), 18일(금)
    const dinner = within(week).getByText('가족 저녁').closest('li') as HTMLElement
    expect(dinner.textContent).toContain('19:00')
    expect(dinner.textContent).toContain('가족')
    // 외부 글자는 태그가 아니라 글자로 (CL S-64)
    expect(within(week).getByText('<b>구글</b> 회의')).toBeTruthy()
    expect(week.querySelector('b')).toBeNull()
    // ③ 아이 존
    const kids = panel('아이 존')
    expect(within(kids).getByLabelText('누적 포인트 4점')).toBeTruthy()
    expect(within(kids).getByText(/1\.영어/)).toBeTruthy()
    expect(within(kids).getByText(/체육복/)).toBeTruthy()
    expect(within(kids).getByText(/15:00 피아노/)).toBeTruthy()
    expect(within(kids).getByRole('button', { name: /양치하기/ }).getAttribute('aria-pressed')).toBe('true')
    expect(within(kids).getByRole('button', { name: /책 30분 읽기/ }).getAttribute('aria-pressed')).toBe('false')
    // ④ 급식(학교 있는 아이만)·저녁
    const meals = panel('오늘 급식·저녁')
    expect(within(meals).getByText('된장찌개, <script>alert(1)</script>')).toBeTruthy()
    expect(meals.querySelector('script')).toBeNull()
    expect(within(meals).queryByText(/둘째/)).toBeNull()
    // ⑤ 목록
    const lists = panel('장보기·할 일')
    expect(within(lists).getByRole('button', { name: /사과/ }).getAttribute('aria-pressed')).toBe('true')
    expect(within(lists).getByRole('button', { name: /가스 점검 신청/ })).toBeTruthy()
    // ⑥ 메모·D-day (분리수거는 PRD Q-10으로 뺌)
    const life = panel('메모·기념일')
    expect(within(life).getByText('현관 전구 갈았어요.')).toBeTruthy()
    expect(within(life).queryByText(/분리수거/)).toBeNull()
    expect(within(life).getByText('D-DAY')).toBeTruthy()
    expect(within(life).getByText('D-5')).toBeTruthy()
  })

  it('?date= 고정 날짜로 불러오고 안내를 보여 줘요', async () => {
    renderAt('/?date=2026-12-18')
    expect(await screen.findByText('고정 날짜 보기: 2026-12-18')).toBeTruthy()
    const [url, init] = dashboardCalls()[0]
    expect(url).toBe('http://api.test/api/v1/dashboard?date=2026-12-18')
    expect(init.headers.Authorization).toBe('Bearer test-access-token')
  })

  it.each(['2026-13-01', '2026-02-30', 'abc'])('잘못된 ?date=%s는 요청 없이 안내해요', async (date) => {
    renderAt(`/?date=${date}`)
    expect(await screen.findByText('날짜 형식이 올바르지 않아요. 예: ?date=2026-12-18')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('날짜를 정하지 않으면 가족 시간대의 오늘로 불러와요', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-18T15:30:00Z')) // 서울 12/19 00:30
    renderAt('/')
    await screen.findByText('불고기, 된장국')
    expect(dashboardCalls()[0][0]).toBe('http://api.test/api/v1/dashboard?date=2026-12-19')
    expect(screen.queryByText(/고정 날짜 보기/)).toBeNull()
  })
})

describe('칸별 "불러오지 못함"', () => {
  it('외부 연동이 실패한 칸만 안내하고 나머지는 그대로예요', async () => {
    const data = sample()
    data.weather = null
    data.air_quality = null
    data.kids[0].school_meals = null
    data.errors = [
      { part: 'weather', code: 'UPSTREAM_ERROR', message: '날씨를 불러오지 못했어요.' },
      { part: 'air_quality', code: 'UPSTREAM_ERROR', message: '대기질을 불러오지 못했어요.' },
      { part: 'calendar', code: 'UPSTREAM_ERROR', message: '캘린더를 불러오지 못했어요.', feed_id: 'f1', label: '엄마 회사' },
      { part: 'school_meal', code: 'UPSTREAM_ERROR', message: '급식을 불러오지 못했어요.', member_id: 'm-kid1' },
    ]
    fetchMock.mockResolvedValue(jsonResponse(200, data))
    renderAt('/?date=2026-12-18')
    await screen.findByText('불고기, 된장국')

    expect(within(panel('시계·날씨')).getByText('날씨: 불러오지 못함')).toBeTruthy()
    expect(within(panel('시계·날씨')).getByText('미세먼지: 불러오지 못함')).toBeTruthy()
    expect(within(panel('시계·날씨')).getByLabelText('지금 시각')).toBeTruthy()
    expect(within(panel('이번 주 일정')).getByText('구글 캘린더 엄마 회사: 불러오지 못함')).toBeTruthy()
    expect(within(panel('이번 주 일정')).getByText('가족 저녁')).toBeTruthy()
    expect(within(panel('오늘 급식·저녁')).getByText('불러오지 못함')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('내일 예보가 없으면 오늘 줄만 보여요', async () => {
    const data = sample()
    data.weather!.tomorrow = null
    fetchMock.mockResolvedValue(jsonResponse(200, data))
    renderAt('/?date=2026-12-18')
    await screen.findByText('불고기, 된장국')
    expect(within(panel('시계·날씨')).getByText('오늘')).toBeTruthy()
    expect(within(panel('시계·날씨')).queryByText('내일')).toBeNull()
  })

  it('지역이 없으면 날씨 칸에 이유를 알려 줘요', async () => {
    const data = sample()
    data.weather = null
    data.air_quality = null
    data.errors = [{ part: 'region', code: 'REGION_NOT_SET', message: '가족 설정에서 지역을 먼저 정해 주세요.' }]
    fetchMock.mockResolvedValue(jsonResponse(200, data))
    renderAt('/?date=2026-12-18')
    expect(await screen.findByText('날씨: 불러오지 못함 (가족 설정에서 지역을 먼저 정해 주세요.)')).toBeTruthy()
  })

  it('급식 없는 날은 "급식 없음"', async () => {
    const data = sample()
    data.kids[0].school_meals = []
    fetchMock.mockResolvedValue(jsonResponse(200, data))
    renderAt('/?date=2026-12-18')
    expect(await within(await screen.findByRole('region', { name: '오늘 급식·저녁' })).findByText('급식 없음')).toBeTruthy()
  })

  it('백엔드에 연결할 수 없으면 칸마다 안내하고, 시계는 계속 보이고, 다시 시도하면 채워져요', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    renderAt('/?date=2026-12-18')
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining('서버에 연결할 수 없어요'),
    )
    expect(screen.getAllByText('불러오지 못함')).toHaveLength(6)
    expect(screen.getByLabelText('지금 시각')).toBeTruthy()

    fetchMock.mockImplementation(async () => jsonResponse(200, sample()))
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('불고기, 된장국')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('다시 불러오기에 실패해도 이전 화면은 남고, 내부 오류 원문은 보이지 않아요', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    renderAt('/?date=2026-12-18')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText('불고기, 된장국')).toBeTruthy()
    fetchMock.mockResolvedValue(jsonResponse(500, { error: { code: 'INTERNAL', message: '내부 오류 원문' } }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS)
    })
    expect(screen.getByRole('alert').textContent).toContain('잠시 문제가 생겼어요')
    expect(screen.getByRole('alert').textContent).toContain('마지막 갱신')
    expect(screen.queryByText(/내부 오류 원문/)).toBeNull()
    expect(screen.getByText('불고기, 된장국')).toBeTruthy()
  })
})

describe('터치 체크', () => {
  it('할 일 체크 → POST, 포인트 갱신 / 다시 누르면 DELETE', async () => {
    renderAt('/?date=2026-12-18')
    const button = await screen.findByRole('button', { name: /책 30분 읽기/ })
    fetchMock.mockResolvedValueOnce(jsonResponse(201, { completion: {}, total_points: 7 }))
    await userEvent.click(button)
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'))
    expect(screen.getByLabelText('누적 포인트 7점')).toBeTruthy()
    const [url, init] = fetchMock.mock.calls.at(-1)!
    expect(url).toBe('http://api.test/api/v1/chores/c2/complete?date=2026-12-18')
    expect(init.method).toBe('POST')

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { member_id: 'm-kid1', total_points: 4 }))
    await userEvent.click(button)
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('false'))
    expect(screen.getByLabelText('누적 포인트 4점')).toBeTruthy()
    expect(fetchMock.mock.calls.at(-1)![1].method).toBe('DELETE')
  })

  it('목록 체크 → PATCH { done }', async () => {
    renderAt('/?date=2026-12-18')
    const button = await screen.findByRole('button', { name: /우유/ })
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { list: { id: 'l1', done: true } }))
    await userEvent.click(button)
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'))
    const [url, init] = fetchMock.mock.calls.at(-1)!
    expect(url).toBe('http://api.test/api/v1/lists/l1')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ done: true })
  })

  it('저장에 실패하면 체크가 바뀌지 않고 안내해요', async () => {
    renderAt('/?date=2026-12-18')
    const button = await screen.findByRole('button', { name: /우유/ })
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await userEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('저장하지 못했어요'))
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('다른 기기에서 이미 체크했으면(409) 체크된 상태로 맞춰요', async () => {
    renderAt('/?date=2026-12-18')
    const button = await screen.findByRole('button', { name: /책 30분 읽기/ })
    // 서버에는 이미 체크돼 있어요: 409 뒤에 다시 불러오면 체크된 상태가 와요.
    fetchMock.mockImplementation(async () => {
      const data = sample()
      data.kids[0].chores[1].done = true
      return jsonResponse(200, data)
    })
    fetchMock.mockResolvedValueOnce(jsonResponse(409, { error: { code: 'CONFLICT', message: '이 날은 이미 체크했어요.' } }))
    await userEvent.click(button)
    await waitFor(() => expect(dashboardCalls()).toHaveLength(2))
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('연달아 눌러도 요청은 하나예요', async () => {
    renderAt('/?date=2026-12-18')
    const button = await screen.findByRole('button', { name: /우유/ })
    let resolve!: (r: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (resolve = r)))
    const user = userEvent.setup()
    await user.click(button)
    await user.click(button)
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/lists/l1'))).toHaveLength(1)
    await act(async () => resolve(jsonResponse(200, {})))
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'))
  })
})

describe('새로고침과 자정 전환', () => {
  it('5분마다 다시 불러오고, 자정이 지나면 새 날짜로 불러와요', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date('2026-12-18T14:59:00Z')) // 서울 23:59
    renderAt('/')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(dashboardCalls().map(([u]) => u)).toEqual(['http://api.test/api/v1/dashboard?date=2026-12-18'])

    // 자정 지나기 (날짜 확인 주기 안에서)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000 + DATE_CHECK_INTERVAL_MS)
    })
    expect(dashboardCalls().map(([u]) => u).at(-1)).toBe('http://api.test/api/v1/dashboard?date=2026-12-19')
    const afterMidnight = dashboardCalls().length
    expect(afterMidnight).toBe(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS)
    })
    expect(dashboardCalls().length).toBe(afterMidnight + 1)
    expect(dashboardCalls().map(([u]) => u).at(-1)).toBe('http://api.test/api/v1/dashboard?date=2026-12-19')
  })

  it('고정 날짜 보기는 자정이 지나도 날짜가 그대로예요', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date('2026-12-18T14:59:00Z'))
    renderAt('/?date=2026-12-01')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000 + DATE_CHECK_INTERVAL_MS)
    })
    expect(new Set(dashboardCalls().map(([u]) => u))).toEqual(new Set(['http://api.test/api/v1/dashboard?date=2026-12-01']))
  })
})

describe('실시간 반영 (WU-13)', () => {
  const TIMERS = { toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] as const }
  const flush = (ms = 0) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  const liveChannels = () => mock.__channels.filter((c) => !c.removed)

  beforeEach(() => {
    mock.__channels.length = 0
  })

  it('자기 가족 비공개 채널을 구독하고, 알림 여러 개를 1초 뒤 한 번의 다시 불러오기로 묶어요', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    renderAt('/?date=2026-12-18')
    await flush()
    expect(dashboardCalls()).toHaveLength(1)
    expect(liveChannels().map((c) => [c.topic, c.isPrivate])).toEqual([['household:h-1', true]])

    const ch = liveChannels()[0]
    await act(async () => ch.setStatus('SUBSCRIBED'))
    ch.emit('change', { table: 'list_items', op: 'delete' })
    ch.emit('change', { table: 'memos', op: 'insert' })
    await flush(CHANGE_DELAY_MS - 100)
    ch.emit('change', { table: 'memos', op: 'update' })
    expect(dashboardCalls()).toHaveLength(1)
    await flush(100)
    expect(dashboardCalls()).toHaveLength(2)
    // 고정 날짜 보기에서도 같은 날짜로 다시 불러와요
    expect(dashboardCalls().at(-1)?.[0]).toBe('http://api.test/api/v1/dashboard?date=2026-12-18')
    await flush(CHANGE_DELAY_MS * 3)
    expect(dashboardCalls()).toHaveLength(2)
  })

  it('다른 이벤트 이름은 무시해요', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    renderAt('/?date=2026-12-18')
    await flush()
    const ch = liveChannels()[0]
    await act(async () => ch.setStatus('SUBSCRIBED'))
    ch.emit('something-else')
    await flush(CHANGE_DELAY_MS * 2)
    expect(dashboardCalls()).toHaveLength(1)
  })

  it('연결이 끊기면 안내하고 다시 연결하며, 다시 연결되면 한 번 다시 불러와요. 5분 새로고침은 계속돼요', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    renderAt('/?date=2026-12-18')
    await flush()
    const first = liveChannels()[0]
    await act(async () => first.setStatus('SUBSCRIBED'))
    expect(screen.queryByText(/실시간 연결이 끊겨/)).toBeNull()

    await act(async () => first.setStatus('CHANNEL_ERROR'))
    expect(screen.getByText(/실시간 연결이 끊겨/)).toBeTruthy()

    // 끊긴 동안에도 5분 새로고침
    await flush(REFRESH_INTERVAL_MS)
    const afterRefresh = dashboardCalls().length
    expect(afterRefresh).toBe(2)
    // 2초 뒤 첫 재시도는 이미 지났어요: 옛 채널은 지우고 새 채널을 만들어요
    expect(first.removed).toBe(true)
    const second = liveChannels()
    expect(second).toHaveLength(1)
    expect(second[0].topic).toBe('household:h-1')

    await act(async () => second[0].setStatus('SUBSCRIBED'))
    await flush(CHANGE_DELAY_MS)
    expect(dashboardCalls()).toHaveLength(afterRefresh + 1)
    expect(screen.queryByText(/실시간 연결이 끊겨/)).toBeNull()
  })

  it('다시 연결 시도는 점점 간격을 늘려요', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    renderAt('/?date=2026-12-18')
    await flush()
    await act(async () => liveChannels()[0].setStatus('TIMED_OUT'))
    await flush(RETRY_BASE_MS)
    expect(mock.__channels).toHaveLength(2)
    await act(async () => liveChannels()[0].setStatus('CHANNEL_ERROR'))
    await flush(RETRY_BASE_MS)
    expect(mock.__channels).toHaveLength(2) // 두 번째는 4초
    await flush(RETRY_BASE_MS)
    expect(mock.__channels).toHaveLength(3)
  })

  it('브라우저가 다시 온라인이 되면 바로 다시 연결해요', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    renderAt('/?date=2026-12-18')
    await flush()
    await act(async () => liveChannels()[0].setStatus('CLOSED'))
    expect(mock.__channels).toHaveLength(1)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(mock.__channels).toHaveLength(2)
    expect(liveChannels()).toHaveLength(1)
  })

  it('화면을 떠나면 채널을 지워요', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    const view = renderAt('/?date=2026-12-18')
    await flush()
    const ch = liveChannels()[0]
    view.unmount()
    expect(ch.removed).toBe(true)
    ch.emit('change')
    await flush(CHANGE_DELAY_MS * 2)
    expect(dashboardCalls()).toHaveLength(1)
  })
})

describe('슬라이드쇼 (WU-14)', () => {
  const TIMERS = { toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] as const }
  const flush = (ms = 0) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  const photo = (id: string) => ({
    id,
    storage_path: `h-1/${id}.jpg`,
    uploaded_by: 'm-mom',
    width: 1920,
    height: 1440,
    size_bytes: 1000,
    created_at: '2026-12-18T00:00:00Z',
    url: `http://supabase.test/storage/v1/object/sign/family-photos/h-1/${id}.jpg?token=t`,
  })
  let photoList: ReturnType<typeof photo>[]
  let household: Record<string, unknown>
  const photoCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/v1/photos'))
  const householdCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/v1/household'))
  const slideshow = () => screen.queryByRole('dialog', { name: /슬라이드쇼/ })

  beforeEach(() => {
    mock.__channels.length = 0
    photoList = [photo('p1'), photo('p2')]
    household = { id: 'h-1', slideshow_idle_minutes: 1, slideshow_night_start: '22:00:00', slideshow_night_end: '07:00:00' }
    fetchMock.mockImplementation(async (url: string) => {
      const u = new URL(url)
      if (u.pathname === '/api/v1/photos') return jsonResponse(200, { photos: photoList, expires_in: 3600 })
      if (u.pathname === '/api/v1/household') return jsonResponse(200, { household })
      return jsonResponse(200, sample(u.searchParams.get('date') ?? '2026-12-18'))
    })
  })

  it('대기 시간(1분)이 지나면 전체 화면 사진으로 바뀌고, 누르면 돌아와요. 그 터치는 아래 버튼을 누르지 않아요', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    vi.setSystemTime(new Date('2026-12-18T03:00:00Z')) // 서울 12:00 (낮)
    renderAt('/?date=2026-12-18')
    await flush()
    expect(slideshow()).toBeNull()

    await flush(59_000)
    expect(slideshow()).toBeNull()
    await flush(2_000)
    const show = slideshow() as HTMLElement
    expect(show).toBeTruthy()
    expect(within(show).getByRole('img', { name: '가족사진' }).getAttribute('src')).toBe(photoList[0].url)

    // 10초마다 다음 사진
    await flush(10_000)
    expect(within(slideshow() as HTMLElement).getByRole('img').getAttribute('src')).toBe(photoList[1].url)

    const writesBefore = fetchMock.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET').length
    await act(async () => {
      ;(slideshow() as HTMLElement).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      ;(slideshow() as HTMLElement).click()
    })
    expect(slideshow()).toBeNull()
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')).toHaveLength(writesBefore)

    // 다시 1분 동안 아무것도 안 하면 또 켜져요
    await flush(61_000)
    expect(slideshow()).toBeTruthy()
  })

  it('대시보드를 쓰는 동안(터치가 있으면) 켜지지 않아요', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    vi.setSystemTime(new Date('2026-12-18T03:00:00Z'))
    renderAt('/?date=2026-12-18')
    await flush()
    await flush(50_000)
    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'))
    })
    await flush(50_000)
    expect(slideshow()).toBeNull()
    await flush(11_000)
    expect(slideshow()).toBeTruthy()
  })

  it('사진이 0장이면 켜지지 않고 대시보드를 그대로 둬요 (CL E-43)', async () => {
    photoList = []
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    vi.setSystemTime(new Date('2026-12-18T14:00:00Z')) // 서울 23:00 (야간)
    renderAt('/?date=2026-12-18')
    await flush()
    await flush(10 * 60_000)
    expect(slideshow()).toBeNull()
    expect(screen.getByRole('main', { name: '가족 대시보드' })).toBeTruthy()
  })

  it('야간 시간대가 시작되면 바로 켜지고, 그 밤에 터치하면 대기 시간을 따라요', async () => {
    household.slideshow_idle_minutes = 30
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    vi.setSystemTime(new Date('2026-12-18T12:59:00Z')) // 서울 21:59
    renderAt('/?date=2026-12-18')
    await flush()
    expect(slideshow()).toBeNull()
    await flush(61_000) // 22:00
    expect(slideshow()).toBeTruthy()
    await act(async () => (slideshow() as HTMLElement).click())
    expect(slideshow()).toBeNull()
    await flush(29 * 60_000)
    expect(slideshow()).toBeNull()
    await flush(61_000)
    expect(slideshow()).toBeTruthy()
  })

  it('보기 주소는 만료 전(45분)에 새로 받고, 사진·가족 설정 알림이 오면 그것만 다시 받아요', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    vi.setSystemTime(new Date('2026-12-18T03:00:00Z'))
    renderAt('/?date=2026-12-18')
    await flush()
    expect(photoCalls()).toHaveLength(1)
    expect(householdCalls()).toHaveLength(1)
    await flush(45 * 60_000)
    expect(photoCalls()).toHaveLength(2)

    const ch = mock.__channels.filter((c) => !c.removed)[0]
    await act(async () => ch.setStatus('SUBSCRIBED'))
    ch.emit('change', { table: 'memos', op: 'insert' })
    await flush(CHANGE_DELAY_MS)
    expect(photoCalls()).toHaveLength(2)
    expect(householdCalls()).toHaveLength(1)

    ch.emit('change', { table: 'photos', op: 'insert' })
    await flush(CHANGE_DELAY_MS)
    expect(photoCalls()).toHaveLength(3)
    expect(householdCalls()).toHaveLength(1)

    ch.emit('change', { table: 'households', op: 'update' })
    await flush(CHANGE_DELAY_MS)
    expect(householdCalls()).toHaveLength(2)
  })

  it('가족 설정에서 대기 시간을 바꾸면 새 값을 써요', async () => {
    household.slideshow_idle_minutes = 10
    vi.useFakeTimers({ toFake: [...TIMERS.toFake] })
    vi.setSystemTime(new Date('2026-12-18T03:00:00Z'))
    renderAt('/?date=2026-12-18')
    await flush()
    await flush(2 * 60_000)
    expect(slideshow()).toBeNull()

    household.slideshow_idle_minutes = 1
    const ch = mock.__channels.filter((c) => !c.removed)[0]
    await act(async () => ch.setStatus('SUBSCRIBED'))
    ch.emit('change', { table: 'households', op: 'update' })
    await flush(CHANGE_DELAY_MS + 1000)
    expect(slideshow()).toBeTruthy()
  })
})
