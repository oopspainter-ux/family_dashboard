import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// 컴포넌트 테스트는 실제 Supabase·백엔드를 부르지 않아요.
// env는 고정 값, supabase 클라이언트는 테스트마다 동작을 바꿀 수 있는 가짜로 바꿔요.
vi.mock('../lib/env.ts', () => ({
  env: {
    supabaseUrl: 'http://supabase.test',
    supabasePublishableKey: 'sb_publishable_test',
    apiBaseUrl: 'http://api.test',
  },
}))

vi.mock('../lib/supabase.ts', async () => {
  const { createSupabaseMock } = await import('./supabaseMock.ts')
  return { supabase: createSupabaseMock() }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
