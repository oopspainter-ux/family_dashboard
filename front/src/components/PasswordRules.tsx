import { PASSWORD_RULES } from '../lib/validation.ts'

// 비밀번호 규칙 안내. 입력할 때마다 지킨 규칙은 ✓, 아직인 규칙은 ✗로 보여 줘요.
export default function PasswordRules({ password, id }: { password: string; id: string }) {
  return (
    <ul className="password-rules" id={id} aria-label="비밀번호 규칙">
      {PASSWORD_RULES.map((rule) => {
        const ok = rule.test(password)
        return (
          <li key={rule.id} className={ok ? 'rule-ok' : 'rule-missing'}>
            <span aria-hidden="true">{ok ? '✓' : '✗'}</span> {rule.label}
            <span className="visually-hidden">{ok ? ' (지킴)' : ' (아직)'}</span>
          </li>
        )
      })}
    </ul>
  )
}
