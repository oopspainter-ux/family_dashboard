import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppConfig } from '../config.js';

const serverAuthOptions = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
} as const;

// 토큰 검증 전용 클라이언트 (공개 키). 서명 키(JWKS)를 캐시하려고 하나만 만들어 재사용해요.
export function createVerifierClient(config: AppConfig): SupabaseClient {
  return createClient(config.supabaseUrl, config.supabasePublishableKey, { auth: serverAuthOptions });
}

// 요청마다 사용자 토큰을 넣은 클라이언트. DB·Storage 접근에 RLS가 사용자 기준으로 적용돼요 (TS §5.1).
export function createUserClient(config: AppConfig, accessToken: string): SupabaseClient {
  return createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: serverAuthOptions,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}
