import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from './App.tsx'
import { AuthProvider } from './auth/AuthProvider.tsx'
import { supabase } from './lib/supabase.ts'
import type { Me } from './lib/types.ts'
import { fakeSession } from './test/supabaseMock.ts'

type MockedSupabase = typeof supabase & { __setSession: (s: ReturnType<typeof fakeSession> | null) => void }
const mock = supabase as unknown as MockedSupabase
const signIn = vi.mocked(supabase.auth.signInWithPassword)
const signUp = vi.mocked(supabase.auth.signUp)

const ME_NO_HOUSEHOLD: Me = { user: { id: 'user-1', email: 'parent@example.com' }, household: null, member: null }
const ME_WITH_HOUSEHOLD: Me = {
  user: { id: 'user-1', email: 'parent@example.com' },
  household: { id: 'h-1', name: '테스트 가족', timezone: 'Asia/Seoul' },
  member: { id: 'm-1', display_name: '엄마', color: '#3366ff', role: 'admin' },
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

let fetchMock: ReturnType<typeof vi.fn>

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <AppRoutes />
        <LocationProbe />
      </AuthProvider>
    </MemoryRouter>,
  )
}

const currentPath = () => screen.getByTestId('location').textContent

beforeEach(() => {
  mock.__setSession(null)
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('보호 라우트', () => {
  it.each(['/', '/manage/events', '/onboarding'])('로그인 없이 %s → /login, 데이터 요청 없음 (CL E-10)', async (path) => {
    renderAt(path)
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeTruthy()
    expect(currentPath()).toBe(path === '/' ? '/login' : `/login?next=${encodeURIComponent(path)}`)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('가족이 없으면 / → /onboarding (CL E-14)', async () => {
    mock.__setSession(fakeSession())
    fetchMock.mockResolvedValue(jsonResponse(200, ME_NO_HOUSEHOLD))
    renderAt('/')
    expect(await screen.findByRole('heading', { name: '가족을 연결해 주세요' })).toBeTruthy()
    expect(currentPath()).toBe('/onboarding')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://api.test/api/v1/me')
    expect(init.headers.Authorization).toBe('Bearer test-access-token')
  })

  it('가족이 있으면 /onboarding → / (CL E-15)', async () => {
    mock.__setSession(fakeSession())
    fetchMock.mockResolvedValue(jsonResponse(200, ME_WITH_HOUSEHOLD))
    renderAt('/onboarding')
    expect(await screen.findByRole('main', { name: '가족 대시보드' })).toBeTruthy()
    expect(currentPath()).toBe('/')
  })

  it('/manage → /manage/events, 관리 메뉴로 이동 (WU-11)', async () => {
    mock.__setSession(fakeSession())
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/me')) return jsonResponse(200, ME_WITH_HOUSEHOLD)
      if (url.includes('/members')) return jsonResponse(200, { members: [] })
      if (url.includes('/events')) return jsonResponse(200, { events: [] })
      if (url.includes('/meals')) return jsonResponse(200, { meals: [] })
      return jsonResponse(200, {})
    })
    const user = userEvent.setup()
    renderAt('/manage')
    expect(await screen.findByRole('heading', { name: '일정', level: 1 })).toBeTruthy()
    expect(currentPath()).toBe('/manage/events')
    // 관리 화면에서는 위쪽 띠의 "관리" 링크 대신 관리 메뉴를 보여 줘요.
    expect(screen.queryByRole('link', { name: '관리' })).toBeNull()
    await user.click(screen.getByRole('link', { name: '저녁 메뉴' }))
    expect(await screen.findByRole('heading', { name: '저녁 메뉴', level: 1 })).toBeTruthy()
    expect(currentPath()).toBe('/manage/meals')
  })

  it('없는 관리 경로(/manage/photos 등 아직 없는 화면)는 404', async () => {
    mock.__setSession(fakeSession())
    fetchMock.mockResolvedValue(jsonResponse(200, ME_WITH_HOUSEHOLD))
    renderAt('/manage/photos')
    expect(await screen.findByRole('heading', { name: '페이지를 찾을 수 없어요' })).toBeTruthy()
  })

  it('로그인한 상태로 /login?next=//evil → / (외부 주소로 가지 않음, CL E-11)', async () => {
    mock.__setSession(fakeSession())
    fetchMock.mockResolvedValue(jsonResponse(200, ME_WITH_HOUSEHOLD))
    renderAt('/login?next=%2F%2Fevil.example')
    await screen.findByRole('main', { name: '가족 대시보드' })
    expect(currentPath()).toBe('/')
  })

  it('API가 401이면 세션을 지우고 로그인 화면 (CL E-13, E-25)', async () => {
    mock.__setSession(fakeSession())
    fetchMock.mockResolvedValue(jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'x' } }))
    renderAt('/')
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeTruthy()
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('백엔드 연결 실패는 안내와 다시 시도 버튼', async () => {
    mock.__setSession(fakeSession())
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderAt('/')
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '서버에 연결할 수 없어요. 잠시 뒤에 다시 시도해 주세요.')
    fetchMock.mockResolvedValue(jsonResponse(200, ME_WITH_HOUSEHOLD))
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByRole('main', { name: '가족 대시보드' })).toBeTruthy()
  })

  it('로그아웃하면 로그인 화면, 이후 보호 화면은 다시 /login (CL E-12)', async () => {
    mock.__setSession(fakeSession())
    fetchMock.mockResolvedValue(jsonResponse(200, ME_WITH_HOUSEHOLD))
    renderAt('/')
    await userEvent.click(await screen.findByRole('button', { name: '로그아웃' }))
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeTruthy()
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(screen.queryByText('테스트 가족')).toBeNull()
  })

  it('없는 주소는 404 화면 (CL E-16)', async () => {
    renderAt('/abc')
    expect(await screen.findByRole('heading', { name: '페이지를 찾을 수 없어요' })).toBeTruthy()
  })
})

describe('로그인 화면', () => {
  it('비밀번호를 비우면 요청 없이 안내 (CL E-02)', async () => {
    renderAt('/login')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('이메일'), 'parent@example.com')
    await user.click(screen.getByRole('button', { name: '로그인' }))
    expect(screen.getByText('비밀번호를 적어 주세요.')).toBeTruthy()
    expect(signIn).not.toHaveBeenCalled()
  })

  it('이메일 형식이 틀리면 요청 없이 안내 (CL E-03)', async () => {
    renderAt('/login')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('이메일'), 'parent')
    await user.type(screen.getByLabelText('비밀번호'), 'Abcdefg1')
    await user.click(screen.getByRole('button', { name: '로그인' }))
    expect(screen.getByText('이메일 형식을 확인해 주세요.')).toBeTruthy()
    expect(signIn).not.toHaveBeenCalled()
  })

  it('틀린 계정은 계정 존재를 알 수 없는 안내, 이메일은 정리해서 보냄 (CL E-01, E-08)', async () => {
    signIn.mockResolvedValue({
      data: { user: null, session: null },
      error: { status: 400, code: 'invalid_credentials', name: 'AuthApiError', message: 'Invalid login credentials' },
    } as never)
    renderAt('/login')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('이메일'), '  Parent@Example.com ')
    await user.type(screen.getByLabelText('비밀번호'), 'Wrongpass1')
    await user.click(screen.getByRole('button', { name: '로그인' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '이메일 또는 비밀번호가 올바르지 않아요.')
    expect(signIn).toHaveBeenCalledWith({ email: 'parent@example.com', password: 'Wrongpass1' })
  })

  it('로그인 버튼을 연타해도 요청은 한 번 (CL E-07)', async () => {
    let resolve: (v: unknown) => void = () => undefined
    signIn.mockReturnValue(new Promise((r) => (resolve = r)) as never)
    renderAt('/login')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('이메일'), 'parent@example.com')
    await user.type(screen.getByLabelText('비밀번호'), 'Abcdefg1')
    const button = screen.getByRole('button', { name: '로그인' })
    await user.click(button)
    await user.click(button)
    await user.keyboard('{Enter}')
    expect(signIn).toHaveBeenCalledTimes(1)
    resolve({ data: { user: null, session: null }, error: { status: 400, code: 'invalid_credentials' } })
    await screen.findByRole('alert')
  })

  it('로그인 성공 → 원래 가려던 화면으로 (CL E-11)', async () => {
    signIn.mockImplementation(async () => {
      mock.__setSession(fakeSession())
      return { data: {}, error: null } as never
    })
    fetchMock.mockResolvedValue(jsonResponse(200, ME_WITH_HOUSEHOLD))
    renderAt('/manage/events')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('이메일'), 'parent@example.com')
    await user.type(screen.getByLabelText('비밀번호'), 'Abcdefg1')
    await user.click(screen.getByRole('button', { name: '로그인' }))
    await waitFor(() => expect(currentPath()).toBe('/manage/events'))
  })
})

describe('가입 화면', () => {
  async function fillSignup(password: string, confirm = password) {
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('이름 (가족에게 보여요)'), '엄마')
    await user.type(screen.getByLabelText('이메일'), 'new@example.com')
    await user.type(screen.getByLabelText('비밀번호'), password)
    await user.type(screen.getByLabelText('비밀번호 확인'), confirm)
    await user.click(screen.getByRole('button', { name: '가입하기' }))
  }

  it.each([
    ['Abcde1z', '8자 이상'],
    ['Abcdefgh', '숫자 포함'],
    ['abcdefg1', '영문 대문자 포함'],
  ])('약한 비밀번호 %s → 부족한 규칙(%s) 안내, 가입 요청 없음 (CL E-06)', async (password, rule) => {
    renderAt('/signup')
    await fillSignup(password)
    expect(screen.getByText(`비밀번호 규칙이 부족해요: ${rule}`)).toBeTruthy()
    expect(signUp).not.toHaveBeenCalled()
  })

  it('비밀번호 확인이 다르면 요청 없음', async () => {
    renderAt('/signup')
    await fillSignup('Abcdefg1', 'Abcdefg2')
    expect(screen.getByText('비밀번호가 서로 달라요.')).toBeTruthy()
    expect(signUp).not.toHaveBeenCalled()
  })

  it('이미 가입된 이메일 → 이해할 수 있는 안내 (CL E-05)', async () => {
    signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { status: 422, code: 'user_already_exists', name: 'AuthApiError', message: 'User already registered' },
    } as never)
    renderAt('/signup')
    await fillSignup('Abcdefg1')
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '이미 가입된 이메일이에요. 로그인해 주세요.')
  })

  it('가입 성공 → 가족이 없으니 온보딩으로, 이름은 메타데이터로', async () => {
    signUp.mockImplementation(async () => {
      const session = fakeSession()
      mock.__setSession(session)
      return { data: { user: session.user, session }, error: null } as never
    })
    fetchMock.mockResolvedValue(jsonResponse(200, ME_NO_HOUSEHOLD))
    renderAt('/signup')
    await fillSignup('Abcdefg1')
    expect(await screen.findByRole('heading', { name: '가족을 연결해 주세요' })).toBeTruthy()
    expect(signUp).toHaveBeenCalledWith({
      email: 'new@example.com',
      password: 'Abcdefg1',
      options: { data: { display_name: '엄마' } },
    })
  })
})

describe('온보딩', () => {
  it('가족 만들기 → 대시보드', async () => {
    mock.__setSession(fakeSession())
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, ME_NO_HOUSEHOLD))
      .mockResolvedValueOnce(jsonResponse(201, { household: ME_WITH_HOUSEHOLD.household }))
      .mockResolvedValueOnce(jsonResponse(200, ME_WITH_HOUSEHOLD))
    renderAt('/onboarding')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('가족 이름'), '  테스트 가족 ')
    await user.click(screen.getByRole('button', { name: '가족 만들기' }))
    expect(await screen.findByRole('main', { name: '가족 대시보드' })).toBeTruthy()
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('http://api.test/api/v1/households')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ name: '테스트 가족' })
  })

  it('틀린 초대 코드 → 서버 안내를 그대로 보여 줌 (CL E-20)', async () => {
    mock.__setSession(fakeSession())
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, ME_NO_HOUSEHOLD))
      .mockResolvedValueOnce(jsonResponse(400, { error: { code: 'INVITE_INVALID', message: '초대 코드가 올바르지 않아요.' } }))
    renderAt('/onboarding')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('초대 코드'), 'WRONGCODE123')
    await user.click(screen.getByRole('button', { name: '합류하기' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '초대 코드가 올바르지 않아요.')
    expect(currentPath()).toBe('/onboarding')
  })

  it('빈 초대 코드는 요청 없이 안내', async () => {
    mock.__setSession(fakeSession())
    fetchMock.mockResolvedValueOnce(jsonResponse(200, ME_NO_HOUSEHOLD))
    renderAt('/onboarding')
    await userEvent.click(await screen.findByRole('button', { name: '합류하기' }))
    expect(screen.getByText('초대 코드를 적어 주세요.')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
