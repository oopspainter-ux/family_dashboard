import { useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { loginErrorMessage } from '../../lib/authErrors.ts'
import { safeNextPath } from '../../lib/redirect.ts'
import { supabase } from '../../lib/supabase.ts'
import { isValidEmail, normalizeEmail } from '../../lib/validation.ts'

// /login: 로그인에 성공하면 GuestOnly가 원래 가려던 화면으로 보내요.
export default function LoginPage() {
  const [params] = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const inFlight = useRef(false)

  const next = safeNextPath(params.get('next'), '')
  const signupLink = next ? `/signup?next=${encodeURIComponent(next)}` : '/signup'

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return // 연타해도 요청은 한 번만 (CL E-07)

    const normalized = normalizeEmail(email)
    const errors: { email?: string; password?: string } = {}
    if (!normalized) errors.email = '이메일을 적어 주세요.'
    else if (!isValidEmail(normalized)) errors.email = '이메일 형식을 확인해 주세요.'
    if (!password) errors.password = '비밀번호를 적어 주세요.'
    setFieldErrors(errors)
    setFormError(null)
    if (errors.email || errors.password) return

    inFlight.current = true
    setSubmitting(true)
    const { error } = await supabase.auth.signInWithPassword({ email: normalized, password })
    if (error) {
      setFormError(loginErrorMessage(error))
      setSubmitting(false)
      inFlight.current = false
    }
    // 성공하면 세션이 바뀌면서 이 화면을 떠나요.
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={handleSubmit} noValidate>
        <h1>로그인</h1>
        {formError && (
          <p className="form-error" role="alert">
            {formError}
          </p>
        )}
        <label className="field">
          <span className="field-label">이메일</span>
          <input
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
          />
          {fieldErrors.email && (
            <span className="field-error" id="login-email-error">
              {fieldErrors.email}
            </span>
          )}
        </label>
        <label className="field">
          <span className="field-label">비밀번호</span>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
          />
          {fieldErrors.password && (
            <span className="field-error" id="login-password-error">
              {fieldErrors.password}
            </span>
          )}
        </label>
        <button type="submit" className="button button-primary" disabled={submitting}>
          {submitting ? '로그인 중…' : '로그인'}
        </button>
        <p className="auth-switch">
          처음이세요? <Link to={signupLink}>회원가입</Link>
        </p>
      </form>
    </main>
  )
}
