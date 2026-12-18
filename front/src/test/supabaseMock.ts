import type { Session } from '@supabase/supabase-js'
import { vi } from 'vitest'

type Listener = (event: string, session: Session | null) => void

// 테스트용 가짜 Supabase Auth. setSession으로 로그인 상태를 바꾸면 구독자에게 알려요.
export function createSupabaseMock() {
  let current: Session | null = null
  const listeners = new Set<Listener>()

  const setSession = (session: Session | null) => {
    current = session
    for (const listener of listeners) listener(session ? 'SIGNED_IN' : 'SIGNED_OUT', session)
  }

  const auth = {
    getSession: vi.fn(async () => ({ data: { session: current }, error: null })),
    onAuthStateChange: vi.fn((listener: Listener) => {
      listeners.add(listener)
      return { data: { subscription: { unsubscribe: () => listeners.delete(listener) } } }
    }),
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(async () => {
      setSession(null)
      return { error: null }
    }),
  }

  // 가짜 Realtime 채널: 테스트에서 알림(emit)과 연결 상태(setStatus)를 흉내 내요.
  const channels: FakeChannel[] = []
  const channel = vi.fn((topic: string, options?: { config?: { private?: boolean } }) => {
    const ch = new FakeChannel(topic, options?.config?.private === true)
    channels.push(ch)
    return ch
  })
  const removeChannel = vi.fn(async (ch: FakeChannel) => {
    ch.removed = true
    return 'ok' as const
  })

  // 가짜 Storage: 서명된 주소로 올리기만 흉내 내요 (WU-14 사진 화면).
  const uploadToSignedUrl = vi.fn(async (path: string) => ({ data: { path, fullPath: `family-photos/${path}` }, error: null as Error | null }))
  const storage = { from: vi.fn(() => ({ uploadToSignedUrl })) }

  return { auth, channel, removeChannel, storage, __setSession: setSession, __channels: channels, __uploadToSignedUrl: uploadToSignedUrl }
}

type BroadcastHandler = (message: { event: string; payload: unknown }) => void

export class FakeChannel {
  removed = false
  private handlers: { event: string; handler: BroadcastHandler }[] = []
  private statusCallback: ((status: string, err?: Error) => void) | null = null

  readonly topic: string
  readonly isPrivate: boolean

  constructor(topic: string, isPrivate: boolean) {
    this.topic = topic
    this.isPrivate = isPrivate
  }

  on(type: string, filter: { event: string }, handler: BroadcastHandler) {
    if (type === 'broadcast') this.handlers.push({ event: filter.event, handler })
    return this
  }

  subscribe(callback?: (status: string, err?: Error) => void) {
    this.statusCallback = callback ?? null
    return this
  }

  // 서버가 이 채널로 보낸 알림
  emit(event: string, payload: unknown = {}) {
    if (this.removed) return
    for (const h of this.handlers) if (h.event === event) h.handler({ event, payload })
  }

  setStatus(status: 'SUBSCRIBED' | 'CLOSED' | 'CHANNEL_ERROR' | 'TIMED_OUT') {
    this.statusCallback?.(status)
  }
}

export function fakeSession(userId = 'user-1'): Session {
  return {
    access_token: 'test-access-token',
    refresh_token: 'test-refresh-token',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user: {
      id: userId,
      email: 'parent@example.com',
      app_metadata: {},
      user_metadata: {},
      aud: 'authenticated',
      created_at: new Date().toISOString(),
    },
  } as Session
}
