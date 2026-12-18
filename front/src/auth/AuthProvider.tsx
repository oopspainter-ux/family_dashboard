import type { Session } from '@supabase/supabase-js'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, errorMessage } from '../lib/api.ts'
import { supabase } from '../lib/supabase.ts'
import type { Me } from '../lib/types.ts'
import { AuthContext, type MeState } from './authContext.ts'

// 내 정보 상태를 어떤 사용자 것인지와 함께 들고 있어요.
// 사용자가 바뀌면 이전 사용자의 값은 쓰지 않아요.
type StoredMe = { userId: string; state: MeState }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [stored, setStored] = useState<StoredMe | null>(null)
  const userId = session?.user.id ?? null
  const loadSeq = useRef(0)

  useEffect(() => {
    let active = true
    const apply = (next: Session | null) => {
      if (!active) return
      setSession(next)
      // 로그아웃하면 이전 내 정보는 버려요. 다시 로그인하면 새로 불러와요.
      if (!next) setStored(null)
    }
    supabase.auth.getSession().then(({ data }) => apply(data.session))
    // 다른 탭의 로그아웃, 토큰 자동 갱신도 여기로 들어와요 (CL E-13, E-17).
    const { data } = supabase.auth.onAuthStateChange((_event, next) => apply(next))
    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [])

  // fetchMe: /me를 불러와 결과만 저장해요. "불러오는 중"은 저장값이 없거나 reloadMe가 표시해요.
  const fetchMe = useCallback(async (forUser: string) => {
    const seq = ++loadSeq.current
    try {
      const me = await api<Me>('/me')
      if (seq === loadSeq.current) setStored({ userId: forUser, state: { status: 'ready', me } })
    } catch (error) {
      if (seq !== loadSeq.current) return
      // 401이면 api()가 세션을 지우고, 보호 라우트가 로그인 화면으로 보내요.
      if (error instanceof ApiError && error.status === 401) return
      setStored({ userId: forUser, state: { status: 'error', message: errorMessage(error) } })
    }
  }, [])

  // 사용자가 바뀔 때만 /me를 다시 불러요 (토큰 갱신만으로는 다시 부르지 않아요).
  useEffect(() => {
    if (!userId) {
      loadSeq.current++
      return
    }
    void fetchMe(userId)
  }, [userId, fetchMe])

  const reloadMe = useCallback(async (options?: { quiet?: boolean }) => {
    if (!userId) return
    if (!options?.quiet) setStored({ userId, state: { status: 'loading' } })
    await fetchMe(userId)
  }, [userId, fetchMe])

  const signOut = useCallback(async () => {
    // 이 기기의 세션만 끝내요. 벽 태블릿 등 다른 기기의 로그인은 그대로 둬요.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
    setSession(null)
    setStored(null)
  }, [])

  const value = useMemo(() => {
    const meState: MeState = !userId
      ? { status: 'idle' }
      : stored?.userId === userId
        ? stored.state
        : { status: 'loading' }
    return { session, meState, reloadMe, signOut }
  }, [session, stored, userId, reloadMe, signOut])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
