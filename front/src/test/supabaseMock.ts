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

  return { auth, __setSession: setSession }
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
