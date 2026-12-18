import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '../../auth/authContext.ts'
import { NOT_IMAGE_MESSAGE, PhotoPrepareError, preparePhoto } from '../../lib/photos.ts'
import { supabase } from '../../lib/supabase.ts'
import { fakeSession } from '../../test/supabaseMock.ts'
import PhotosPage from './PhotosPage.tsx'

// /manage/photos (WU-14). 이미지 줄이기(캔버스)는 jsdom에 없어서 preparePhoto만 가짜로 바꿔요.
// preparePhoto 안의 계산(크기·EXIF 확인)은 lib/photos.test.ts에서, 실제 브라우저 동작은 브라우저에서 확인해요.
vi.mock('../../lib/photos.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/photos.ts')>()
  return { ...actual, preparePhoto: vi.fn() }
})

type MockedSupabase = typeof supabase & {
  __setSession: (s: ReturnType<typeof fakeSession> | null) => void
  __uploadToSignedUrl: ReturnType<typeof vi.fn>
}
const mock = supabase as unknown as MockedSupabase
const prepare = vi.mocked(preparePhoto)

const MEMBERS = [
  { id: 'm-mom', display_name: '엄마', color: '#E8590C', role: 'admin', neis_office_code: null, neis_school_code: null, school_name: null },
]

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

function jsonResponse(status: number, body?: unknown) {
  if (status === 204) return new Response(null, { status })
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const PHOTOS = [
  {
    id: 'p1',
    storage_path: 'h-1/p1.jpg',
    uploaded_by: 'm-mom',
    width: 1920,
    height: 1440,
    size_bytes: 1000,
    created_at: '2026-12-17T03:00:00Z',
    url: 'http://supabase.test/sign/p1',
  },
  { id: 'p2', storage_path: 'h-1/p2.jpg', uploaded_by: null, width: 800, height: 600, size_bytes: 1000, created_at: '2026-12-18T03:00:00Z', url: null },
]

let fetchMock: ReturnType<typeof vi.fn>
let photoList: typeof PHOTOS
let uploadUrlResponses: (() => Response)[]
let n = 0

const calls = (method: string, path: string) =>
  fetchMock.mock.calls
    .map(([url, init]) => ({
      method: (init?.method ?? 'GET') as string,
      path: String(url).replace('http://api.test/api/v1', ''),
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    }))
    .filter((c) => c.method === method && c.path === path)

function file(name: string, type = 'image/jpeg') {
  return new File([new Uint8Array([1, 2, 3])], name, { type })
}

beforeEach(() => {
  mock.__setSession(fakeSession())
  photoList = PHOTOS
  uploadUrlResponses = []
  n = 0
  prepare.mockImplementation(async () => ({ blob: new Blob([new Uint8Array(10)], { type: 'image/jpeg' }), width: 1920, height: 1440 }))
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = String(url).replace('http://api.test/api/v1', '')
    if (method === 'GET' && path === '/members') return jsonResponse(200, { members: MEMBERS })
    if (method === 'GET' && path === '/photos') return jsonResponse(200, { photos: photoList, expires_in: 3600 })
    if (method === 'POST' && path === '/photos/upload-url') {
      const next = uploadUrlResponses.shift()
      if (next) return next()
      n += 1
      return jsonResponse(201, {
        upload: { storage_path: `h-1/new-${n}.jpg`, signed_url: 'x', token: `tok-${n}`, content_type: 'image/jpeg', max_bytes: 5242880, expires_in: 7200 },
      })
    }
    if (method === 'POST' && path === '/photos') return jsonResponse(201, { photo: {} })
    if (method === 'DELETE') return jsonResponse(204)
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: '없음' } })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderPage() {
  return render(
    <MemoryRouter>
      <AuthContext.Provider value={auth}>
        <PhotosPage />
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

describe('/manage/photos 가족사진', () => {
  it('목록: 사진·올린 사람(탈퇴한 구성원)·장수, 지우기는 확인 뒤', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPage()
    expect(await screen.findByRole('heading', { name: '사진 목록 (2/200)' })).toBeTruthy()
    expect(screen.getByRole('img', { name: '12월 17일에 올린 사진' }).getAttribute('src')).toBe('http://supabase.test/sign/p1')
    expect(screen.getByText('사진을 불러오지 못했어요')).toBeTruthy()
    expect(screen.getByText(/탈퇴한 구성원/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '12월 17일에 올린 사진 지우기' }))
    await waitFor(() => expect(calls('DELETE', '/photos/p1')).toHaveLength(1))
    expect((await screen.findByRole('status')).textContent).toContain('사진을 지웠어요.')
  })

  it('지우기를 취소하면 요청하지 않아요', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPage()
    await user.click(await screen.findByRole('button', { name: '12월 17일에 올린 사진 지우기' }))
    expect(calls('DELETE', '/photos/p1')).toHaveLength(0)
  })

  it('사진이 없으면 안내해요', async () => {
    photoList = []
    renderPage()
    expect(await screen.findByText(/아직 사진이 없어요/)).toBeTruthy()
  })

  it('여러 장: 줄인 사진을 서명 주소로 올리고 등록해요. 이미지가 아닌 파일·끊긴 업로드는 이유를 알려 주고 등록하지 않아요 (CL E-40, E-44)', async () => {
    const user = userEvent.setup()
    prepare.mockImplementation(async (f: File) => {
      if (f.name === 'report.jpg') throw new PhotoPrepareError(NOT_IMAGE_MESSAGE)
      return { blob: new Blob([new Uint8Array(10)], { type: 'image/jpeg' }), width: 1920, height: 1080 }
    })
    mock.__uploadToSignedUrl
      .mockResolvedValueOnce({ data: { path: 'h-1/new-1.jpg' }, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error('Failed to fetch') })
    renderPage()
    await screen.findByRole('heading', { name: '사진 목록 (2/200)' })
    const input = screen.getByLabelText('올릴 사진 고르기') as HTMLInputElement
    expect(input.accept).toContain('image/jpeg')
    expect(input.multiple).toBe(true)

    await user.upload(input, [file('a.jpg'), file('report.jpg'), file('b.png', 'image/png')])
    const list = await screen.findByRole('list', { name: '올리는 사진' })
    await waitFor(() => expect(within(list).getAllByText(/올렸어요|올리지 못했어요/)).toHaveLength(3))

    const rows = within(list).getAllByRole('listitem')
    expect(rows[0].textContent).toContain('a.jpg올렸어요')
    expect(rows[1].textContent).toContain(NOT_IMAGE_MESSAGE)
    expect(rows[2].textContent).toContain('인터넷 연결을 확인')

    // 서명 주소로 올린 것은 2장(이미지가 아닌 파일은 주소도 받지 않음), 등록은 성공한 1장만
    expect(calls('POST', '/photos/upload-url')).toHaveLength(2)
    expect(calls('POST', '/photos/upload-url')[0].body).toEqual({ content_type: 'image/jpeg' })
    expect(mock.__uploadToSignedUrl).toHaveBeenCalledWith('h-1/new-1.jpg', 'tok-1', expect.any(Blob), { contentType: 'image/jpeg' })
    expect(calls('POST', '/photos')).toEqual([{ method: 'POST', path: '/photos', body: { storage_path: 'h-1/new-1.jpg', width: 1920, height: 1080 } }])

    expect(screen.getByRole('status').textContent).toBe('사진 1장을 올렸어요.')
    expect(screen.getByRole('alert').textContent).toContain('2장은 올리지 못했어요')
    // 올린 뒤 목록을 다시 불러와요
    await waitFor(() => expect(calls('GET', '/photos').length).toBeGreaterThanOrEqual(2))
  })

  it('200장이 차면 그 뒤 사진은 올리지 않고 안내해요 (CL E-42)', async () => {
    const user = userEvent.setup()
    uploadUrlResponses = [
      () =>
        jsonResponse(201, {
          upload: { storage_path: 'h-1/last.jpg', signed_url: 'x', token: 'tok', content_type: 'image/jpeg', max_bytes: 5242880, expires_in: 7200 },
        }),
      () =>
        jsonResponse(409, {
          error: { code: 'PHOTO_LIMIT_REACHED', message: '사진은 가족당 200장까지 올릴 수 있어요. 다른 사진을 지운 뒤 올려 주세요.' },
        }),
    ]
    renderPage()
    await screen.findByRole('heading', { name: '사진 목록 (2/200)' })
    await user.upload(screen.getByLabelText('올릴 사진 고르기'), [file('1.jpg'), file('2.jpg'), file('3.jpg')])
    const list = await screen.findByRole('list', { name: '올리는 사진' })
    await waitFor(() => expect(within(list).getAllByText(/올렸어요|올리지 않았어요/)).toHaveLength(3))
    const rows = within(list).getAllByRole('listitem')
    expect(rows[0].textContent).toContain('올렸어요')
    expect(rows[1].textContent).toContain('200장까지 올릴 수 있어요')
    expect(rows[2].textContent).toContain('올리지 않았어요')
    expect(calls('POST', '/photos/upload-url')).toHaveLength(2)
    expect(prepare).toHaveBeenCalledTimes(2)
  })
})
