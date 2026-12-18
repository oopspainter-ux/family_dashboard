import { createClient } from '@supabase/supabase-js'
import { env } from './env.ts'

// Supabase 클라이언트 (Auth 전용으로 써요. 데이터는 백엔드 API를 거쳐요).
// 세션은 브라우저 저장소에 남고, 액세스 토큰은 만료 전에 자동으로 갱신돼요 (TS §5.1, CL E-17).
export const supabase = createClient(env.supabaseUrl, env.supabasePublishableKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
})
