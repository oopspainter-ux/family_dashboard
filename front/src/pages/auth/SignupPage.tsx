import { useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import PasswordRules from '../../components/PasswordRules.tsx'
import { signupErrorMessage } from '../../lib/authErrors.ts'
import { safeNextPath } from '../../lib/redirect.ts'
import { supabase } from '../../lib/supabase.ts'
import { failedPasswordRules, isValidEmail, normalizeEmail } from '../../lib/validation.ts'

interface FieldErrors {
  displayName?: string
  email?: string
  password?: string
  passwordConfirm?: string
}

// /signup: 이메일 확인 없이 바로 로그인돼요 (TS §5.2). 가입 뒤에는 가족이 없으니 온보딩으로 가요.
export default function SignupPage() {
  const [params] = useSearchParams()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const inFlight = useRef(false)

  const next = safeNextPath(params.get('next'), '')
  const loginLink = next ? `/login?next=${encodeURIComponent(next)}` : '/login'

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return

    const name = displayName.trim()
    const normalized = normalizeEmail(email)
    const errors: FieldErrors = {}
    if (!name) errors.displayName = '가족에게 보일 이름을 적어 주세요.'
    else if (name.length > 30) errors.displayName = '이름은 30자까지예요.'
    if (!normalized) errors.email = '이메일을 적어 주세요.'
    else if (!isValidEmail(normalized)) errors.email = '이메일 형식을 확인해 주세요.'
    const missing = failedPasswordRules(password)
    if (!password) errors.password = '비밀번호를 적어 주세요.'
    else if (missing.length > 0) errors.password = `비밀번호 규칙이 부족해요: ${missing.map((r) => r.label).join(', ')}`
    if (!errors.password && password !== passwordConfirm) errors.passwordConfirm = '비밀번호가 서로 달라요.'
    setFieldErrors(errors)
    setFormError(null)
    if (Object.values(errors).some(Boolean)) return

    inFlight.current = true
    setSubmitting(true)
    const { data, error } = await supabase.auth.signUp({
      email: normalized,
      password,
      options: { data: { display_name: name } },
    })
    if (error || !data.session) {
      setFormError(error ? signupErrorMessage(error) : '가입은 됐지만 로그인하지 못했어요. 로그인 화면에서 다시 시도해 주세요.')
      setSubmitting(false)
      inFlight.current = false
    }
    // 성공하면 세션이 생기면서 이 화면을 떠나요.
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={handleSubmit} noValidate>
        <h1>회원가입</h1>
        {formError && (
          <p className="form-error" role="alert">
            {formError}
          </p>
        )}
        <label className="field">
          <span className="field-label">이름 (가족에게 보여요)</span>
          <input
            type="text"
            name="displayName"
            autoComplete="nickname"
            maxLength={30}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            aria-invalid={Boolean(fieldErrors.displayName)}
            aria-describedby={fieldErrors.displayName ? 'signup-name-error' : undefined}
          />
          {fieldErrors.displayName && (
            <span className="field-error" id="signup-name-error">
              {fieldErrors.displayName}
            </span>
          )}
        </label>
        <label className="field">
          <span className="field-label">이메일</span>
          <input
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? 'signup-email-error' : undefined}
          />
          {fieldErrors.email && (
            <span className="field-error" id="signup-email-error">
              {fieldErrors.email}
            </span>
          )}
        </label>
        <label className="field">
          <span className="field-label">비밀번호</span>
          <input
            type="password"
            name="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? 'signup-password-error password-rules' : 'password-rules'}
          />
          {fieldErrors.password && (
            <span className="field-error" id="signup-password-error">
              {fieldErrors.password}
            </span>
          )}
        </label>
        <PasswordRules password={password} id="password-rules" />
        <label className="field">
          <span className="field-label">비밀번호 확인</span>
          <input
            type="password"
            name="passwordConfirm"
            autoComplete="new-password"
            value={passwordConfirm}
            onChange={(e) => setPasswordConfirm(e.target.value)}
            aria-invalid={Boolean(fieldErrors.passwordConfirm)}
            aria-describedby={fieldErrors.passwordConfirm ? 'signup-confirm-error' : undefined}
          />
          {fieldErrors.passwordConfirm && (
            <span className="field-error" id="signup-confirm-error">
              {fieldErrors.passwordConfirm}
            </span>
          )}
        </label>
        <button type="submit" className="button button-primary" disabled={submitting}>
          {submitting ? '가입하는 중…' : '가입하기'}
        </button>
        <p className="auth-switch">
          이미 계정이 있나요? <Link to={loginLink}>로그인</Link>
        </p>
      </form>
    </main>
  )
}
