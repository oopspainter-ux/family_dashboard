import type { Session } from '@supabase/supabase-js'
import { createContext, useContext } from 'react'
import type { Me } from '../lib/types.ts'

// 로그인 상태와 내 정보(/me)를 나눠 주는 컨텍스트. 값은 AuthProvider가 채워요.
// - session: undefined = 아직 확인 중, null = 로그인 안 함
// - meState: 로그인한 경우에만 불러와요. 가족이 없으면 me.household가 null이에요.
export type MeState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; me: Me }
  | { status: 'error'; message: string }

export interface AuthContextValue {
  session: Session | null | undefined
  meState: MeState
  /** /me 다시 불러오기. quiet면 "불러오는 중" 화면 없이 값만 바꿔요(가족 이름·시간대 변경 뒤). */
  reloadMe: (options?: { quiet?: boolean }) => Promise<void>
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth는 AuthProvider 안에서만 쓸 수 있어요.')
  return value
}
