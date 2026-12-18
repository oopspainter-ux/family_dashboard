import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '../../auth/authContext.ts'
import { supabase } from '../../lib/supabase.ts'
import type { Member } from '../../lib/types.ts'
import { fakeSession } from '../../test/supabaseMock.ts'
import ChoresPage from './ChoresPage.tsx'
import EventsPage from './EventsPage.tsx'
import KidsPage from './KidsPage.tsx'
import MealsPage from './MealsPage.tsx'

type MockedSupabase = typeof supabase & { __setSession: (s: ReturnType<typeof fakeSession> | null) => void }
const mock = supabase as unknown as MockedSupabase

const MEMBERS = [
  { id: 'm-mom', display_name: '엄마', color: '#E8590C', role: 'admin', neis_office_code: null, neis_school_code: null, school_name: null },
  { id: 'm-kid1', display_name: '첫째', color: '#2F9E44', role: 'child', neis_office_code: 'E10', neis_school_code: '7310001', school_name: '인천송명초등학교' },
  { id: 'm-kid2', display_name: '둘째', color: '#AE3EC9', role: 'child', neis_office_code: null, neis_school_code: null, school_name: null },
]

function authAs(role: Member['role']): AuthContextValue {
  return {
    session: fakeSession(),
    meState: {
      status: 'ready',
      me: {
        user: { id: 'user-1', email: 'parent@example.com' },
        household: { id: 'h-1', name: '우리 가족', timezone: 'Asia/Seoul' },
        member: { id: 'm-mom', display_name: '엄마', color: '#E8590C', role },
      },
    },
    reloadMe: async () => undefined,
    signOut: async () => undefined,
  }
}

function jsonResponse(status: number, body?: unknown) {
  if (status === 204) return new Response(null, { status })
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

type Handler = (method: string, path: string, body: unknown) => Response | undefined
let fetchMock: ReturnType<typeof vi.fn>
let handler: Handler

/** 기본 응답: 구성원 목록, 나머지 목록은 비어 있음, 쓰기는 성공 */
function defaultResponse(method: string, path: string): Response {
  if (method === 'GET') {
    if (path.startsWith('/members')) return jsonResponse(200, { members: MEMBERS })
    if (path.startsWith('/events')) return jsonResponse(200, { events: [] })
    if (path.startsWith('/timetable')) return jsonResponse(200, { entries: [] })
    if (path.startsWith('/supplies')) return jsonResponse(200, { supplies: [] })
    if (path.startsWith('/academies')) return jsonResponse(200, { academies: [] })
    if (path.startsWith('/chores')) return jsonResponse(200, { chores: [] })
    if (path.startsWith('/meals')) return jsonResponse(200, { meals: [] })
  }
  if (method === 'DELETE') return jsonResponse(204)
  return jsonResponse(201, {})
}

const calls = (method: string, prefix: string) =>
  fetchMock.mock.calls
    .map(([url, init]) => ({
      method: (init?.method ?? 'GET') as string,
      path: String(url).replace('http://api.test/api/v1', ''),
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    }))
    .filter((c) => c.method === method && c.path.startsWith(prefix))

function renderPage(page: React.ReactNode, role: Member['role'] = 'admin') {
  return render(
    <MemoryRouter>
      <AuthContext.Provider value={authAs(role)}>{page}</AuthContext.Provider>
    </MemoryRouter>,
  )
}

const validationError = (message: string, path: string) =>
  jsonResponse(400, { error: { code: 'VALIDATION_ERROR', message: '입력값을 확인해 주세요.', details: [{ path, message }] } })

beforeEach(() => {
  mock.__setSession(fakeSession())
  handler = () => undefined
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = String(url).replace('http://api.test/api/v1', '')
    const body = init?.body ? JSON.parse(init.body as string) : undefined
    return handler(method, path, body) ?? defaultResponse(method, path)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('/manage/events 일정', () => {
  it('가족 시간대 기준 시각으로 일정을 추가하고 목록을 다시 불러와요', async () => {
    const user = userEvent.setup()
    renderPage(<EventsPage />)
    const form = await screen.findByRole('form', { name: '일정 추가' })
    await screen.findByRole('option', { name: '첫째' })

    await user.type(within(form).getByLabelText('제목'), '치과')
    await user.selectOptions(within(form).getByLabelText('누구 일정'), '첫째')
    fireEvent.change(within(form).getByLabelText('시작 날짜'), { target: { value: '2026-12-21' } })
    fireEvent.change(within(form).getByLabelText('시작 시간'), { target: { value: '16:00' } })
    fireEvent.change(within(form).getByLabelText('끝 시간'), { target: { value: '17:30' } })
    const before = calls('GET', '/events').length
    await user.click(within(form).getByRole('button', { name: '일정 추가' }))

    expect((await screen.findByRole('status')).textContent).toContain('일정을 추가했어요.')
    expect(calls('POST', '/events')[0].body).toEqual({
      title: '치과',
      member_id: 'm-kid1',
      all_day: false,
      starts_at: '2026-12-21T07:00:00.000Z', // 서울 16:00
      ends_at: '2026-12-21T08:30:00.000Z',
    })
    await waitFor(() => expect(calls('GET', '/events').length).toBe(before + 1))
  })

  it('종일 일정은 시작일 0시 ~ 끝 날짜 다음 날 0시로 저장해요 (구성원 없음 = 가족 전체)', async () => {
    const user = userEvent.setup()
    renderPage(<EventsPage />)
    const form = await screen.findByRole('form', { name: '일정 추가' })
    await user.type(within(form).getByLabelText('제목'), '가족 여행')
    await user.click(within(form).getByLabelText('종일'))
    expect(within(form).queryByLabelText('시작 시간')).toBeNull()
    fireEvent.change(within(form).getByLabelText('시작 날짜'), { target: { value: '2026-12-24' } })
    fireEvent.change(within(form).getByLabelText('끝 날짜'), { target: { value: '2026-12-25' } })
    await user.click(within(form).getByRole('button', { name: '일정 추가' }))

    await screen.findByRole('status')
    expect(calls('POST', '/events')[0].body).toEqual({
      title: '가족 여행',
      member_id: null,
      all_day: true,
      starts_at: '2026-12-23T15:00:00.000Z',
      ends_at: '2026-12-25T15:00:00.000Z',
    })
  })

  it('서버가 입력을 거절하면 이유를 함께 보여 줘요', async () => {
    const user = userEvent.setup()
    handler = (method, path) =>
      method === 'POST' && path === '/events' ? validationError('끝나는 시간은 시작 시간보다 빠를 수 없어요.', 'ends_at') : undefined
    renderPage(<EventsPage />)
    const form = await screen.findByRole('form', { name: '일정 추가' })
    await user.type(within(form).getByLabelText('제목'), '치과')
    await user.click(within(form).getByRole('button', { name: '일정 추가' }))
    expect((await screen.findByRole('alert')).textContent).toContain('입력값을 확인해 주세요. 끝나는 시간은 시작 시간보다 빠를 수 없어요.')
  })

  it('목록의 일정을 고치고 지워요', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const event = {
      id: 'e-1',
      member_id: 'm-kid2',
      title: '소풍',
      starts_at: '2026-12-22T00:00:00.000Z', // 서울 09:00
      ends_at: '2026-12-22T05:00:00.000Z',
      all_day: false,
    }
    handler = (method, path) => (method === 'GET' && path.startsWith('/events') ? jsonResponse(200, { events: [event] }) : undefined)
    renderPage(<EventsPage />)
    expect(await screen.findByText('12월 22일 (화) 09:00 ~ 14:00', { exact: false })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '소풍 고치기' }))
    const form = screen.getByRole('form', { name: '일정 고치기' })
    expect((within(form).getByLabelText('제목') as HTMLInputElement).value).toBe('소풍')
    expect((within(form).getByLabelText('시작 시간') as HTMLInputElement).value).toBe('09:00')
    await user.clear(within(form).getByLabelText('제목'))
    await user.type(within(form).getByLabelText('제목'), '현장 체험')
    await user.click(within(form).getByRole('button', { name: '고친 내용 저장' }))
    await screen.findByText('일정을 고쳤어요.')
    expect(calls('PATCH', '/events/e-1')[0].body).toMatchObject({ title: '현장 체험', member_id: 'm-kid2' })

    await user.click(screen.getByRole('button', { name: '소풍 지우기' }))
    await screen.findByText('일정을 지웠어요.')
    expect(calls('DELETE', '/events/e-1')).toHaveLength(1)
  })
})

describe('/manage/kids 아이', () => {
  it('아이만 탭으로 보여 주고, 시간표·준비물·학원은 고른 아이로 저장해요', async () => {
    const user = userEvent.setup()
    renderPage(<KidsPage />)
    const tabs = await screen.findAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['첫째', '둘째'])
    await user.click(screen.getByRole('tab', { name: '둘째' }))

    const tt = await screen.findByRole('form', { name: '시간표 추가' })
    await user.selectOptions(within(tt).getByLabelText('요일'), '3')
    await user.selectOptions(within(tt).getByLabelText('교시'), '2')
    await user.type(within(tt).getByLabelText('과목'), '음악')
    await user.click(within(tt).getByRole('button', { name: '넣기' }))
    await waitFor(() => expect(calls('POST', '/timetable')).toHaveLength(1))
    expect(calls('POST', '/timetable')[0].body).toEqual({ member_id: 'm-kid2', weekday: 3, period: 2, subject: '음악' })

    const sp = screen.getByRole('form', { name: '준비물 추가' })
    await user.click(within(sp).getByLabelText('특정 날짜'))
    fireEvent.change(within(sp).getByLabelText('날짜'), { target: { value: '2026-12-24' } })
    await user.type(within(sp).getByLabelText('준비물'), '도시락')
    await user.click(within(sp).getByRole('button', { name: '넣기' }))
    await waitFor(() => expect(calls('POST', '/supplies')).toHaveLength(1))
    expect(calls('POST', '/supplies')[0].body).toEqual({ member_id: 'm-kid2', weekday: null, date: '2026-12-24', item: '도시락' })

    const ac = screen.getByRole('form', { name: '학원 추가' })
    await user.type(within(ac).getByLabelText('학원 이름'), '태권도')
    await user.selectOptions(within(ac).getByLabelText('요일'), '2')
    await user.click(within(ac).getByRole('button', { name: '넣기' }))
    await waitFor(() => expect(calls('POST', '/academies')).toHaveLength(1))
    expect(calls('POST', '/academies')[0].body).toEqual({
      member_id: 'm-kid2',
      name: '태권도',
      weekday: 2,
      start_time: '15:00',
      end_time: '16:00',
    })
  })

  it('관리자는 학교를 검색해 연결해요', async () => {
    const user = userEvent.setup()
    handler = (method, path) =>
      method === 'GET' && path.startsWith('/schools')
        ? jsonResponse(200, {
            schools: [
              {
                neis_office_code: 'B10',
                neis_school_code: '7010001',
                school_name: '서울가람초등학교',
                office_name: '서울특별시교육청',
                school_kind: '초등학교',
                address: '서울특별시 어딘가',
              },
            ],
          })
        : undefined
    renderPage(<KidsPage />)
    await user.click(await screen.findByRole('tab', { name: '둘째' }))
    expect(screen.getByText('연결된 학교가 없어요.', { exact: false })).toBeTruthy()
    await user.type(screen.getByLabelText('학교 이름으로 검색'), '가람')
    await user.click(screen.getByRole('button', { name: '검색' }))
    expect(calls('GET', '/schools')[0].path).toBe(`/schools?q=${encodeURIComponent('가람')}`)
    await user.click(await screen.findByRole('button', { name: '서울가람초등학교 연결' }))
    await screen.findByText('서울가람초등학교에 연결했어요.')
    expect(calls('PATCH', '/members/m-kid2')[0].body).toEqual({
      neis_office_code: 'B10',
      neis_school_code: '7010001',
      school_name: '서울가람초등학교',
    })
  })

  it('보호자에게는 학교 연결·아이 추가가 보이지 않아요', async () => {
    renderPage(<KidsPage />, 'parent')
    expect(await screen.findByText('연결된 학교:', { exact: false })).toBeTruthy()
    expect(screen.getByText('학교 연결은 가족 관리자가 할 수 있어요.')).toBeTruthy()
    expect(screen.queryByLabelText('학교 이름으로 검색')).toBeNull()
    expect(screen.queryByRole('button', { name: '+ 아이 프로필 추가' })).toBeNull()
  })

  it('관리자는 아이 프로필을 추가할 수 있어요 (아이가 없을 때도)', async () => {
    const user = userEvent.setup()
    handler = (method, path) => {
      if (method === 'GET' && path === '/members') return jsonResponse(200, { members: [MEMBERS[0]] })
      if (method === 'POST' && path === '/members') return jsonResponse(201, { member: { ...MEMBERS[2], id: 'm-new' } })
      return undefined
    }
    renderPage(<KidsPage />)
    expect(await screen.findByText('아직 아이 프로필이 없어요.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '+ 아이 프로필 추가' }))
    await user.type(screen.getByLabelText('아이 이름'), '셋째')
    await user.click(screen.getByRole('button', { name: '추가' }))
    await waitFor(() => expect(calls('POST', '/members')).toHaveLength(1))
    expect(calls('POST', '/members')[0].body).toEqual({ display_name: '셋째' })
  })
})

describe('/manage/chores 할 일', () => {
  it('포인트가 범위를 벗어나면 보내지 않고, 맞으면 아이·요일과 함께 저장해요', async () => {
    const user = userEvent.setup()
    renderPage(<ChoresPage />)
    const form = await screen.findByRole('form', { name: '할 일 추가' })
    expect(within(form).getAllByRole('option').map((o) => o.textContent)).toEqual(['첫째', '둘째'])
    await user.selectOptions(within(form).getByLabelText('아이'), '둘째')
    await user.type(within(form).getByLabelText('할 일'), '신발 정리')
    const points = within(form).getByLabelText('포인트 (0~100)')
    await user.clear(points)
    await user.type(points, '200')
    await user.click(within(form).getByRole('button', { name: '할 일 추가' }))
    expect((await screen.findByRole('alert')).textContent).toContain('포인트는 0부터 100까지의 정수로 적어 주세요.')
    expect(calls('POST', '/chores')).toHaveLength(0)

    await user.clear(points)
    await user.type(points, '5')
    await user.click(within(form).getByLabelText('토'))
    await user.click(within(form).getByLabelText('일'))
    await user.click(within(form).getByRole('button', { name: '할 일 추가' }))
    await screen.findByText('할 일을 추가했어요.')
    expect(calls('POST', '/chores')[0].body).toEqual({
      member_id: 'm-kid2',
      title: '신발 정리',
      points: 5,
      weekdays: [1, 2, 3, 4, 5],
      active: true,
    })
  })

  it('쉬기를 누르면 active를 끄고, 목록에 요일·포인트를 보여 줘요', async () => {
    const user = userEvent.setup()
    const chore = { id: 'c-1', member_id: 'm-kid1', title: '책 읽기', points: 3, weekdays: [1, 2, 3, 4, 5], active: true }
    handler = (method, path) => (method === 'GET' && path === '/chores' ? jsonResponse(200, { chores: [chore] }) : undefined)
    renderPage(<ChoresPage />)
    expect(await screen.findByText('⭐ 3점 · 월~금', { exact: false })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '책 읽기 쉬기' }))
    await waitFor(() => expect(calls('PATCH', '/chores/c-1')).toHaveLength(1))
    expect(calls('PATCH', '/chores/c-1')[0].body).toEqual({ active: false })
  })
})

describe('/manage/meals 저녁 메뉴', () => {
  it('날짜별로 저장하고, 칸을 비우고 저장하면 지워요', async () => {
    const user = userEvent.setup()
    vi.useFakeTimers({ now: new Date('2026-12-18T03:00:00Z'), toFake: ['Date'] })
    handler = (method, path) =>
      method === 'GET' && path.startsWith('/meals')
        ? jsonResponse(200, { meals: [{ id: 'meal-1', date: '2026-12-18', dinner_menu: '불고기' }] })
        : undefined
    renderPage(<MealsPage />)
    expect(await screen.findByText('12월 14일 (월) ~ 12월 27일 (일)')).toBeTruthy()
    expect(calls('GET', '/meals')[0].path).toBe('/meals?from=2026-12-14&to=2026-12-27')

    const today = await screen.findByDisplayValue('불고기')
    await user.type(screen.getByLabelText('12월 19일 (토)'), '카레')
    await user.click(screen.getByRole('button', { name: '12월 19일 (토) 저녁 메뉴 저장' }))
    await waitFor(() => expect(calls('PUT', '/meals/2026-12-19')).toHaveLength(1))
    expect(calls('PUT', '/meals/2026-12-19')[0].body).toEqual({ dinner_menu: '카레' })

    await user.clear(today)
    await user.click(screen.getByRole('button', { name: '12월 18일 (금) 저녁 메뉴 저장' }))
    await waitFor(() => expect(calls('DELETE', '/meals/2026-12-18')).toHaveLength(1))
    vi.useRealTimers()
  })

  it('다음 주로 옮기면 그 주에 저장된 메뉴가 칸에 채워져요', async () => {
    const user = userEvent.setup()
    vi.useFakeTimers({ now: new Date('2026-12-18T03:00:00Z'), toFake: ['Date'] })
    handler = (method, path) => {
      if (method !== 'GET' || !path.startsWith('/meals')) return undefined
      const meals = path.includes('from=2026-12-21')
        ? [{ id: 'meal-2', date: '2026-12-28', dinner_menu: '떡국' }]
        : [{ id: 'meal-1', date: '2026-12-18', dinner_menu: '불고기' }]
      return jsonResponse(200, { meals })
    }
    renderPage(<MealsPage />)
    await screen.findByDisplayValue('불고기')
    await user.click(screen.getByRole('button', { name: '다음 주 →' }))
    expect(await screen.findByDisplayValue('떡국')).toBeTruthy()
    expect((screen.getByLabelText('12월 28일 (월)') as HTMLInputElement).value).toBe('떡국')
    vi.useRealTimers()
  })
})
