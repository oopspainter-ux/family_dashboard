// 프론트엔드 환경 변수 (TS §4.1). 빌드 결과에 포함돼 공개되니 공개(publishable) 키만 둬요.
function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`환경 변수 ${name}가 비어 있어요. front/.env를 확인해 주세요.`)
  return value
}

export const env = {
  supabaseUrl: required('VITE_SUPABASE_URL', import.meta.env.VITE_SUPABASE_URL),
  supabasePublishableKey: required('VITE_SUPABASE_PUBLISHABLE_KEY', import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY),
  apiBaseUrl: required('VITE_API_BASE_URL', import.meta.env.VITE_API_BASE_URL).replace(/\/+$/, ''),
}
