import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '../../auth/authContext.ts'
import { supabase } from '../../lib/supabase.ts'
import type { Member } from '../../lib/types.ts'
import { leaveOutcome } from '../../lib/manage.ts'
import { fakeSession } from '../../test/supabaseMock.ts'
import AccountPage from './AccountPage.tsx'
import AnniversariesPage from './AnniversariesPage.tsx'
import CalendarsPage from './CalendarsPage.tsx'
import FamilyPage from './FamilyPage.tsx'
import ListsPage from './ListsPage.tsx'
import MemosPage from './MemosPage.tsx'

// 관리 화면 2 (WU-12): 목록·메모·기념일·가족 설정·캘린더 연결·탈퇴·가족 삭제

type MockedSupabase = typeof supabase & { __setSession: (s: ReturnType<typeof fakeSession> | null) => void }
const mock = supabase as unknown as MockedSupabase

const MEMBERS = [
  { id: 'm-mom', display_name: '엄마', color: '#E8590C', role: 'admin', neis_office_code: null, neis_school_code: null, school_name: null },
  { id: 'm-dad', display_name: '아빠', color: '#1971C2', role: 'parent', neis_office_code: null, neis_school_code: null, school_name: null },
  { id: 'm-kid1', display_name: '첫째', color: '#2F9E44', role: 'child', neis_office_code: null, neis_school_code: null, school_name: null },
]

const HOUSEHOLD = {
  id: 'h-1',
  name: '우리 가족',
  region_name: '서울특별시',
  latitude: 37.56,
  longitude: 126.97,
  timezone: 'Asia/Seoul',
  recycling_weekdays: [3],
  slideshow_idle_minutes: 5,
  slideshow_night_start: '22:00:00',
  slideshow_night_end: '07:00:00',
}

let reloadMe: ReturnType<typeof vi.fn>
let signOut: ReturnType<typeof vi.fn>

function authAs(role: Member['role'], memberId = role === 'parent' ? 'm-dad' : 'm-mom'): AuthContextValue {
  const member = MEMBERS.find((m) => m.id === memberId)!
  return {
    session: fakeSession(),
    meState: {
      status: 'ready',
      me: {
        user: { id: 'user-1', email: 'parent@example.com' },
        household: { id: 'h-1', name: '우리 가족', timezone: 'Asia/Seoul' },
        member: { id: member.id, display_name: member.display_name, color: member.color, role },
      },
    },
    reloadMe: reloadMe as unknown as AuthContextValue['reloadMe'],
    signOut: signOut as unknown as AuthContextValue['signOut'],
  }
}

function jsonResponse(status: number, body?: unknown) {
  if (status === 204) return new Response(null, { status })
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

type Handler = (method: string, path: string, body: unknown) => Response | undefined
let fetchMock: ReturnType<typeof vi.fn>
let handler: Handler

function defaultResponse(method: string, path: string): Response {
  if (method === 'GET') {
    if (path.startsWith('/members')) return jsonResponse(200, { members: MEMBERS })
    if (path.startsWith('/household')) return jsonResponse(200, { household: HOUSEHOLD })
    if (path.startsWith('/lists')) return jsonResponse(200, { items: [] })
    if (path.startsWith('/memos')) return jsonResponse(200, { memos: [] })
    if (path.startsWith('/anniversaries')) return jsonResponse(200, { anniversaries: [] })
    if (path.startsWith('/calendar-feeds')) return jsonResponse(200, { feeds: [] })
  }
  if (method === 'DELETE') return jsonResponse(204)
  if (method === 'PATCH') return jsonResponse(200, {})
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

const writes = () => fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET')

function renderPage(page: React.ReactNode, role: Member['role'] = 'admin') {
  return render(
    <MemoryRouter initialEntries={['/manage/x']}>
      <AuthContext.Provider value={authAs(role)}>
        <Routes>
          <Route path="/manage/x" element={page} />
          <Route path="/login" element={<p>로그인 화면</p>} />
          <Route path="/onboarding" element={<p>온보딩 화면</p>} />
        </Routes>
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

const validationError = (message: string, path: string) =>
  jsonResponse(400, { error: { code: 'VALIDATION_ERROR', message: '입력값을 확인해 주세요.', details: [{ path, message }] } })

beforeEach(() => {
  mock.__setSession(fakeSession())
  handler = () => undefined
  reloadMe = vi.fn(async () => undefined)
  signOut = vi.fn(async () => undefined)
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

describe('/manage/lists 장보기·할 일', () => {
  it('고른 목록에 넣고, 체크하면 done을 바꾸고, 다 한 항목을 한꺼번에 지워요', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    handler = (method, path) =>
      method === 'GET' && path.startsWith('/lists')
        ? jsonResponse(200, {
            items: [
              { id: 'l1', list_type: 'shopping', title: '우유', done: false, created_at: '2026-12-18T00:00:00Z' },
              { id: 'l2', list_type: 'shopping', title: '달걀', done: true, created_at: '2026-12-18T00:00:00Z' },
            ],
          })
        : undefined
    renderPage(<ListsPage />)
    const form = await screen.findByRole('form', { name: '항목 추가' })
    await user.click(within(form).getByLabelText('공용 할 일'))
    await user.type(within(form).getByLabelText('항목'), '택배 보내기')
    await user.click(within(form).getByRole('button', { name: '넣기' }))
    expect((await screen.findByRole('status')).textContent).toContain('목록에 넣었어요.')
    expect(calls('POST', '/lists')[0].body).toEqual({ list_type: 'todo', title: '택배 보내기' })

    await user.click(await screen.findByLabelText('우유 다 했어요'))
    await waitFor(() => expect(calls('PATCH', '/lists/l1')[0]?.body).toEqual({ done: true }))

    await user.click(screen.getByRole('button', { name: '다 한 항목 지우기 (1)' }))
    await waitFor(() => expect(calls('DELETE', '/lists/l2')).toHaveLength(1))
    expect(calls('DELETE', '/lists/l1')).toHaveLength(0)
  })

  it('빈 항목은 보내지 않아요', async () => {
    const user = userEvent.setup()
    renderPage(<ListsPage />)
    const form = await screen.findByRole('form', { name: '항목 추가' })
    await user.click(within(form).getByRole('button', { name: '넣기' }))
    expect((await screen.findByRole('alert')).textContent).toContain('항목을 적어 주세요.')
    expect(writes()).toHaveLength(0)
  })
})

describe('/manage/memos 메모', () => {
  it('메모를 남기고, 작성자가 없으면 "탈퇴한 구성원"으로 보여요', async () => {
    const user = userEvent.setup()
    handler = (method, path) =>
      method === 'GET' && path.startsWith('/memos')
        ? jsonResponse(200, {
            memos: [
              { id: 'n1', content: '할머니 오심', author_member_id: 'm-dad', created_at: '2026-12-18T01:00:00Z' },
              { id: 'n2', content: '예전 메모', author_member_id: null, created_at: '2026-12-17T01:00:00Z' },
            ],
          })
        : undefined
    renderPage(<MemosPage />)
    expect(await screen.findByText('할머니 오심')).toBeTruthy()
    expect(await screen.findByText(/탈퇴한 구성원/)).toBeTruthy()
    expect(screen.getByText(/12월 18일 10:00/)).toBeTruthy() // 서울 시각

    const form = screen.getByRole('form', { name: '메모 쓰기' })
    await user.type(within(form).getByLabelText('메모'), '우산 챙기기')
    await user.click(within(form).getByRole('button', { name: '메모 남기기' }))
    await screen.findByText('메모를 남겼어요.')
    expect(calls('POST', '/memos')[0].body).toEqual({ content: '우산 챙기기' })
  })
})

describe('/manage/anniversaries 기념일', () => {
  it('매년 반복 기념일을 넣고, 서버 오류 이유를 보여 줘요', async () => {
    const user = userEvent.setup()
    let first = true
    handler = (method, path) => {
      if (method === 'POST' && path === '/anniversaries' && first) {
        first = false
        return validationError('기념일 이름은(는) 50자까지예요.', 'title')
      }
      return undefined
    }
    renderPage(<AnniversariesPage />)
    const form = await screen.findByRole('form', { name: '기념일 추가' })
    await user.type(within(form).getByLabelText('기념일 이름'), '첫째 생일')
    await user.type(within(form).getByLabelText('날짜'), '2018-03-05')
    await user.click(within(form).getByRole('button', { name: '기념일 추가' }))
    expect((await screen.findByRole('alert')).textContent).toContain('기념일 이름은(는) 50자까지예요.')
    await user.click(within(form).getByRole('button', { name: '기념일 추가' }))
    await screen.findByText('기념일을 넣었어요.')
    expect(calls('POST', '/anniversaries')[1].body).toEqual({ title: '첫째 생일', date: '2018-03-05', repeats_yearly: true })
  })
})

describe('/manage/family 가족 설정', () => {
  it('관리자는 지역을 검색해 고르고, 날씨용 좌표를 저장해요', async () => {
    const user = userEvent.setup()
    handler = (method, path) =>
      method === 'GET' && path.startsWith('/geocode')
        ? jsonResponse(200, {
            results: [
              { name: '수원시', label: '수원시, 경기도', admin1: '경기도', admin2: null, country: '대한민국', country_code: 'KR', latitude: 37.29, longitude: 127.01, timezone: 'Asia/Seoul' },
            ],
          })
        : undefined
    renderPage(<FamilyPage />)
    const search = await screen.findByRole('form', { name: '지역 검색' })
    await user.type(within(search).getByLabelText('지역 검색'), '수원')
    await user.click(within(search).getByRole('button', { name: '찾기' }))
    await user.click(await screen.findByRole('button', { name: '수원시, 경기도 고르기' }))
    await screen.findByText(/지역을 "수원시, 경기도"\(으\)로 바꿨어요/)
    expect(calls('GET', '/geocode')[0].path).toBe('/geocode?q=%EC%88%98%EC%9B%90')
    // 시간대가 같으면 timezone은 보내지 않아요.
    expect(calls('PATCH', '/household')[0].body).toEqual({ region_name: '수원시, 경기도', latitude: 37.29, longitude: 127.01 })
  })

  it('가족 이름을 바꾸면 위쪽 띠도 바뀌도록 /me를 조용히 다시 불러요', async () => {
    const user = userEvent.setup()
    renderPage(<FamilyPage />)
    const form = await screen.findByRole('form', { name: '가족 이름 바꾸기' })
    const input = within(form).getByLabelText('가족 이름')
    await user.clear(input)
    await user.type(input, '행복한 집')
    await user.click(within(form).getByRole('button', { name: '저장' }))
    await screen.findByText('가족 이름을 바꿨어요.')
    expect(calls('PATCH', '/household')[0].body).toEqual({ name: '행복한 집' })
    expect(reloadMe).toHaveBeenCalledWith({ quiet: true })
  })

  it('분리수거 요일과 슬라이드쇼 설정을 저장해요 (야간 끄면 null)', async () => {
    const user = userEvent.setup()
    renderPage(<FamilyPage />)
    const recycling = await screen.findByRole('form', { name: '분리수거 요일' })
    await user.click(within(recycling).getByLabelText('토'))
    await user.click(within(recycling).getByRole('button', { name: '저장' }))
    await waitFor(() => expect(calls('PATCH', '/household')[0]?.body).toEqual({ recycling_weekdays: [3, 6] }))

    const slideshow = screen.getByRole('form', { name: '슬라이드쇼 설정' })
    const idle = within(slideshow).getByLabelText('대기 시간 (분, 1~120)')
    await user.clear(idle)
    await user.type(idle, '200')
    await user.click(within(slideshow).getByRole('button', { name: '저장' }))
    expect((await within(slideshow.parentElement!).findByRole('alert')).textContent).toContain('1분부터 120분까지')
    await user.clear(idle)
    await user.type(idle, '10')
    await user.click(within(slideshow).getByLabelText('야간에는 바로 사진으로 바꾸기'))
    await user.click(within(slideshow).getByRole('button', { name: '저장' }))
    await waitFor(() =>
      expect(calls('PATCH', '/household')[1]?.body).toEqual({ slideshow_idle_minutes: 10, slideshow_night_start: null, slideshow_night_end: null }),
    )
  })

  it('구성원 색을 바꾸고, 아이를 추가하고, 초대 코드를 만들어요', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    handler = (method, path) => (method === 'POST' && path === '/invites' ? jsonResponse(201, { code: 'ABCD2345EFGH' }) : undefined)
    renderPage(<FamilyPage />)
    const dad = await screen.findByRole('form', { name: '아빠 정보 바꾸기' })
    const color = within(dad).getByLabelText('아빠 색')
    // input[type=color]는 fireEvent로 값을 바꿔요.
    const { fireEvent } = await import('@testing-library/react')
    fireEvent.input(color, { target: { value: '#ff0000' } })
    await user.click(within(dad).getByRole('button', { name: '저장' }))
    await waitFor(() => expect(calls('PATCH', '/members/m-dad')[0]?.body).toEqual({ display_name: '아빠', color: '#ff0000' }))

    // 내보내기 확인 창에서 취소하면 요청하지 않아요.
    await user.click(within(dad).getByRole('button', { name: '내보내기' }))
    expect(calls('DELETE', '/members')).toHaveLength(0)
    // 자기 자신은 내보낼 수 없어요.
    expect(within(screen.getByRole('form', { name: '엄마 정보 바꾸기' })).queryByRole('button', { name: '내보내기' })).toBeNull()

    const addChild = screen.getByRole('form', { name: '아이 프로필 추가' })
    await user.type(within(addChild).getByLabelText('아이 이름'), '둘째')
    await user.click(within(addChild).getByRole('button', { name: '아이 추가' }))
    await waitFor(() => expect(calls('POST', '/members')[0]?.body).toMatchObject({ display_name: '둘째' }))

    await user.click(screen.getByRole('button', { name: '초대 코드 만들기' }))
    expect(await screen.findByText('ABCD2345EFGH')).toBeTruthy()
    expect(calls('POST', '/invites')[0].body).toEqual({})
  })

  it('보호자에게는 관리자 전용 기능이 보이지 않고, 자기 이름·색만 바꿀 수 있어요', async () => {
    renderPage(<FamilyPage />, 'parent')
    expect(await screen.findByText('서울특별시', { exact: false })).toBeTruthy()
    await screen.findByRole('form', { name: '아빠 정보 바꾸기' })
    expect(screen.queryByRole('form', { name: '가족 이름 바꾸기' })).toBeNull()
    expect(screen.queryByRole('form', { name: '지역 검색' })).toBeNull()
    expect(screen.queryByRole('form', { name: '분리수거 요일' })).toBeNull()
    expect(screen.queryByRole('form', { name: '슬라이드쇼 설정' })).toBeNull()
    expect(screen.queryByRole('form', { name: '아이 프로필 추가' })).toBeNull()
    expect(screen.queryByRole('form', { name: '엄마 정보 바꾸기' })).toBeNull()
    expect(screen.queryByRole('button', { name: /초대 코드/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '내보내기' })).toBeNull()
    expect(screen.getByText(/10분|5분 동안 만지지 않으면/)).toBeTruthy()
  })
})

describe('/manage/calendars 구글 캘린더', () => {
  it('구성원 캘린더를 연결하고, 서버가 거절한 주소는 이유를 보여 줘요', async () => {
    const user = userEvent.setup()
    let first = true
    handler = (method, path) => {
      if (method === 'POST' && path === '/calendar-feeds' && first) {
        first = false
        return validationError('구글 캘린더의 iCal 주소(https://calendar.google.com/calendar/ical/.../basic.ics)만 등록할 수 있어요.', 'ical_url')
      }
      return undefined
    }
    renderPage(<CalendarsPage />)
    expect(screen.getByText('iCal 주소 찾는 방법')).toBeTruthy()
    const form = await screen.findByRole('form', { name: '캘린더 연결' })
    await screen.findByRole('option', { name: '아빠' })
    await user.selectOptions(within(form).getByLabelText('누구 캘린더'), '아빠')
    await user.type(within(form).getByLabelText('캘린더 이름'), '아빠 회사')
    await user.type(within(form).getByLabelText('iCal 주소 (비공개 주소)'), 'https://example.com/a.ics')
    await user.click(within(form).getByRole('button', { name: '연결' }))
    expect((await screen.findByRole('alert')).textContent).toContain('구글 캘린더의 iCal 주소')

    const input = within(form).getByLabelText('iCal 주소 (비공개 주소)')
    await user.clear(input)
    await user.type(input, 'https://calendar.google.com/calendar/ical/a%40gmail.com/private-abc/basic.ics')
    await user.click(within(form).getByRole('button', { name: '연결' }))
    await screen.findByText(/캘린더를 연결했어요/)
    expect(calls('POST', '/calendar-feeds')[1].body).toEqual({
      member_id: 'm-dad',
      label: '아빠 회사',
      ical_url: 'https://calendar.google.com/calendar/ical/a%40gmail.com/private-abc/basic.ics',
    })
  })

  it('연결 목록은 가린 주소와 불러오기 오류를 보여 주고, 지울 수 있어요', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    handler = (method, path) =>
      method === 'GET' && path.startsWith('/calendar-feeds')
        ? jsonResponse(200, {
            feeds: [
              {
                id: 'f1',
                member_id: 'm-mom',
                label: '엄마 개인',
                ical_url_masked: 'https://calendar.google.com/calendar/ical/•••/private-•••/basic.ics',
                last_fetched_at: null,
                last_error: '캘린더를 찾을 수 없어요.',
                created_at: '2026-12-18T00:00:00Z',
              },
            ],
          })
        : undefined
    renderPage(<CalendarsPage />)
    expect(await screen.findByText(/private-•••/)).toBeTruthy()
    expect(screen.getByText(/불러오지 못했어요: 캘린더를 찾을 수 없어요./)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '엄마 개인 연결 지우기' }))
    await waitFor(() => expect(calls('DELETE', '/calendar-feeds/f1')).toHaveLength(1))
  })
})

describe('/manage/account 탈퇴·가족 삭제', () => {
  it('탈퇴는 확인 문구를 넣어야 하고, 취소하면 아무 요청도 보내지 않아요', async () => {
    const user = userEvent.setup()
    renderPage(<AccountPage />)
    await user.click(await screen.findByRole('button', { name: '계정 탈퇴…' }))
    const form = screen.getByRole('form', { name: '계정 탈퇴 확인' })
    // 엄마(관리자)가 나가면 아빠에게 관리자가 넘어간다고 안내
    expect(within(form).getByText(/가족 관리자는 아빠님에게 넘어가요/)).toBeTruthy()
    expect((within(form).getByRole('button', { name: '탈퇴하기' }) as HTMLButtonElement).disabled).toBe(true)
    await user.type(within(form).getByRole('textbox'), '탈퇴')
    await user.click(within(form).getByRole('button', { name: '취소' }))
    expect(screen.queryByRole('form', { name: '계정 탈퇴 확인' })).toBeNull()
    expect(writes()).toHaveLength(0)
    expect(signOut).not.toHaveBeenCalled()
  })

  it('확인 문구를 넣고 탈퇴하면 로그아웃하고 로그인 화면으로 가요', async () => {
    const user = userEvent.setup()
    renderPage(<AccountPage />)
    await user.click(await screen.findByRole('button', { name: '계정 탈퇴…' }))
    const form = screen.getByRole('form', { name: '계정 탈퇴 확인' })
    await user.type(within(form).getByRole('textbox'), '탈퇴합니다')
    await user.click(within(form).getByRole('button', { name: '탈퇴하기' }))
    expect(await screen.findByText('로그인 화면')).toBeTruthy()
    expect(calls('DELETE', '/me')[0].body).toEqual({ confirm: '탈퇴합니다' })
    expect(signOut).toHaveBeenCalled()
  })

  it('관리자는 가족 이름을 그대로 넣어야 가족을 지울 수 있고, 지우면 온보딩으로 가요', async () => {
    const user = userEvent.setup()
    renderPage(<AccountPage />)
    await user.click(await screen.findByRole('button', { name: '가족 삭제…' }))
    const form = screen.getByRole('form', { name: '가족 삭제 확인' })
    expect(within(form).getByText(/가족사진 파일이 모두 지워져요/)).toBeTruthy()
    const button = within(form).getByRole('button', { name: '가족 삭제' }) as HTMLButtonElement
    await user.type(within(form).getByRole('textbox'), '우리 가')
    expect(button.disabled).toBe(true)
    await user.type(within(form).getByRole('textbox'), '족')
    await user.click(button)
    expect(await screen.findByText('온보딩 화면')).toBeTruthy()
    expect(calls('DELETE', '/household')[0].body).toEqual({ name: '우리 가족' })
    expect(reloadMe).toHaveBeenCalled()
  })

  it('가족 삭제 화면을 열었다가 취소하면 아무것도 지우지 않아요', async () => {
    const user = userEvent.setup()
    renderPage(<AccountPage />)
    await user.click(await screen.findByRole('button', { name: '가족 삭제…' }))
    const form = screen.getByRole('form', { name: '가족 삭제 확인' })
    await user.type(within(form).getByRole('textbox'), '우리 가족')
    await user.click(within(form).getByRole('button', { name: '취소' }))
    expect(writes()).toHaveLength(0)
    expect(screen.getByRole('button', { name: '가족 삭제…' })).toBeTruthy()
  })

  it('보호자에게는 가족 삭제가 보이지 않아요', async () => {
    renderPage(<AccountPage />, 'parent')
    expect(await screen.findByRole('button', { name: '계정 탈퇴…' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '가족 삭제…' })).toBeNull()
    expect(screen.queryByText('가족 삭제 (관리자)')).toBeNull()
  })
})

describe('leaveOutcome (탈퇴하면 가족이 어떻게 되나)', () => {
  const kid = { id: 'k', role: 'child' as const, display_name: '첫째' }
  it('보호자는 그냥 나가요', () => {
    expect(leaveOutcome({ id: 'p', role: 'parent' }, [{ id: 'a', role: 'admin', display_name: '엄마' }, { id: 'p', role: 'parent', display_name: '아빠' }])).toEqual({ kind: 'left' })
  })
  it('관리자가 나가면 가장 먼저 합류한 보호자에게 넘어가요', () => {
    expect(
      leaveOutcome({ id: 'a', role: 'admin' }, [
        { id: 'a', role: 'admin', display_name: '엄마' },
        kid,
        { id: 'p1', role: 'parent', display_name: '아빠' },
        { id: 'p2', role: 'parent', display_name: '할머니' },
      ]),
    ).toEqual({ kind: 'transferred', to: '아빠' })
  })
  it('남는 보호자가 없으면 가족이 지워져요 (아이는 세지 않아요)', () => {
    expect(leaveOutcome({ id: 'a', role: 'admin' }, [{ id: 'a', role: 'admin', display_name: '엄마' }, kid])).toEqual({ kind: 'household_deleted' })
  })
})

describe('/manage/account 혼자 남은 관리자', () => {
  it('남는 보호자가 없으면 가족 전체가 지워진다고 안내해요', async () => {
    const user = userEvent.setup()
    handler = (method, path) =>
      method === 'GET' && path.startsWith('/members') ? jsonResponse(200, { members: [MEMBERS[0], MEMBERS[2]] }) : undefined
    renderPage(<AccountPage />)
    await user.click(await screen.findByRole('button', { name: '계정 탈퇴…' }))
    const form = screen.getByRole('form', { name: '계정 탈퇴 확인' })
    expect(within(form).getByText(/남는 보호자가 없어서 가족 전체가 함께 지워져요/)).toBeTruthy()
    expect(within(form).queryByText(/탈퇴한 구성원/)).toBeNull()
  })
})

describe('/manage/calendars 공개 주소 안내', () => {
  it('공개 주소(/public/basic.ics)를 넣으면 비공개 주소를 넣으라고 알려 줘요', async () => {
    const user = userEvent.setup()
    renderPage(<CalendarsPage />)
    const form = await screen.findByRole('form', { name: '캘린더 연결' })
    const input = within(form).getByLabelText('iCal 주소 (비공개 주소)')
    await user.type(input, 'https://calendar.google.com/calendar/ical/a%40gmail.com/private-abc/basic.ics')
    expect(within(form).queryByRole('note')).toBeNull()
    await user.clear(input)
    await user.type(input, 'https://calendar.google.com/calendar/ical/a%40gmail.com/public/basic.ics')
    expect(within(form).getByRole('note').textContent).toContain('공개 주소')
  })
})
