// 로그인 뒤 돌아갈 주소: 우리 사이트 안의 경로만 허용해요 (TS §9, CL E-11).
// "//evil.com", "/\evil.com", "https://..." 같은 값은 모두 기본 경로로 바꿔요.
export function safeNextPath(raw: string | null | undefined, fallback = '/'): string {
  if (!raw) return fallback
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback
  if (raw.includes('\\')) return fallback
  // 제어 문자(탭·줄바꿈 등)는 브라우저가 지우면서 "//"를 만들 수 있어서 막아요.
  for (const ch of raw) {
    const code = ch.charCodeAt(0)
    if (code < 0x20 || code === 0x7f) return fallback
  }
  // 로그인·가입 화면으로 다시 돌아가는 것은 의미가 없어서 기본 경로로 보내요.
  const pathOnly = raw.split(/[?#]/)[0]
  if (pathOnly === '/login' || pathOnly === '/signup') return fallback
  return raw
}

export function loginPathFor(next: string): string {
  const safe = safeNextPath(next, '')
  return safe && safe !== '/' ? `/login?next=${encodeURIComponent(safe)}` : '/login'
}
