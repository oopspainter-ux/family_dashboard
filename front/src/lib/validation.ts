// 가입·로그인 입력 검사. Supabase Auth 설정(TS §5.2)과 같은 규칙으로 미리 안내하고, 최종 판단은 Supabase가 해요.

export interface PasswordRule {
  id: 'length' | 'lower' | 'upper' | 'digit'
  label: string
  test: (password: string) => boolean
}

export const PASSWORD_RULES: PasswordRule[] = [
  { id: 'length', label: '8자 이상', test: (p) => p.length >= 8 },
  { id: 'lower', label: '영문 소문자 포함', test: (p) => /[a-z]/.test(p) },
  { id: 'upper', label: '영문 대문자 포함', test: (p) => /[A-Z]/.test(p) },
  { id: 'digit', label: '숫자 포함', test: (p) => /[0-9]/.test(p) },
]

export function failedPasswordRules(password: string): PasswordRule[] {
  return PASSWORD_RULES.filter((rule) => !rule.test(password))
}

// 앞뒤 공백을 지우고 소문자로 맞춰서 같은 계정으로 인식되게 해요 (CL E-08).
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_PATTERN.test(email)
}
