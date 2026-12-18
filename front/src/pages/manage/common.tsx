import type { ReactNode } from 'react'
import { weekdayLabel } from '../../lib/dashboard.ts'
import { WEEKDAYS, type FullMember } from '../../lib/manage.ts'
import type { LoadState } from './hooks.ts'

// 관리 화면 공통 부품 (화면 조각). 데이터·저장 도우미는 hooks.ts에 있어요.

/** 불러오는 중·실패 안내 */
export function LoadGate<T>({
  state,
  onRetry,
  children,
}: {
  state: LoadState<T>
  onRetry: () => void
  children: (data: T) => ReactNode
}) {
  if (state.status === 'loading') return <p className="hint">불러오는 중…</p>
  if (state.status === 'error') {
    return (
      <div className="manage-load-error">
        <p className="form-error" role="alert">
          불러오지 못했어요. {state.message}
        </p>
        <button type="button" className="button button-secondary" onClick={onRetry}>
          다시 시도
        </button>
      </div>
    )
  }
  return <>{children(state.data)}</>
}

/** 저장 결과 안내: 오류는 role=alert, 성공은 role=status */
export function FormMessage({ error, done }: { error: string | null; done?: string | null }) {
  if (error) {
    return (
      <p className="form-error" role="alert">
        {error}
      </p>
    )
  }
  if (done) {
    return (
      <p className="form-done" role="status">
        {done}
      </p>
    )
  }
  return null
}

/** 구성원 이름 앞 색 점 (색만으로 구분하지 않게 이름과 함께 써요) */
export function MemberBadge({ member }: { member: Pick<FullMember, 'display_name' | 'color'> | null }) {
  return (
    <span className="member-badge">
      <span className="member-dot" style={{ background: member?.color ?? '#6b7280' }} aria-hidden="true" />
      {member?.display_name ?? '가족 전체'}
    </span>
  )
}

/** 요일 여러 개 고르기 (할 일 템플릿) */
export function WeekdayChecks({
  value,
  onChange,
  legend,
}: {
  value: number[]
  onChange: (days: number[]) => void
  legend: string
}) {
  const toggle = (day: number) =>
    onChange(value.includes(day) ? value.filter((d) => d !== day) : [...value, day].sort((a, b) => a - b))
  return (
    <fieldset className="weekday-checks">
      <legend className="field-label">{legend}</legend>
      <div className="weekday-checks-row">
        {WEEKDAYS.map((day) => (
          <label key={day} className={value.includes(day) ? 'weekday-check checked' : 'weekday-check'}>
            <input type="checkbox" checked={value.includes(day)} onChange={() => toggle(day)} />
            {weekdayLabel(day)}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** 요일 하나 고르기 */
export function WeekdaySelect({
  id,
  value,
  onChange,
}: {
  id: string
  value: number
  onChange: (day: number) => void
}) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {WEEKDAYS.map((day) => (
        <option key={day} value={day}>
          {weekdayLabel(day)}요일
        </option>
      ))}
    </select>
  )
}
