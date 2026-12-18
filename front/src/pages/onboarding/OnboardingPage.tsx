import { useRef, useState, type FormEvent } from 'react'
import { useAuth } from '../../auth/authContext.ts'
import { api, ApiError, errorMessage } from '../../lib/api.ts'
import type { Household } from '../../lib/types.ts'

// /onboarding: 가족이 없는 사용자가 가족을 만들거나 초대 코드로 합류해요.
// 성공하면 /me를 다시 불러요. 가족이 생기면 RequireNoHousehold가 대시보드로 보내요.
export default function OnboardingPage() {
  const { reloadMe } = useAuth()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [createError, setCreateError] = useState<string | null>(null)
  const [joinError, setJoinError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'create' | 'join' | null>(null)
  const inFlight = useRef(false)

  async function run(kind: 'create' | 'join', request: () => Promise<unknown>, setError: (m: string | null) => void) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(kind)
    setCreateError(null)
    setJoinError(null)
    try {
      await request()
      await reloadMe()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'ALREADY_IN_HOUSEHOLD') {
        // 다른 기기에서 이미 가족이 생겼으면 그 가족으로 이동해요.
        await reloadMe()
        return
      }
      setError(errorMessage(error))
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return setCreateError('가족 이름을 적어 주세요.')
    if (trimmed.length > 50) return setCreateError('가족 이름은 50자까지예요.')
    void run('create', () => api<{ household: Household }>('/households', { method: 'POST', body: { name: trimmed } }), setCreateError)
  }

  function handleJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = code.trim()
    if (!trimmed) return setJoinError('초대 코드를 적어 주세요.')
    if (trimmed.length > 64) return setJoinError('초대 코드가 너무 길어요.')
    void run('join', () => api<{ household: Household }>('/households/join', { method: 'POST', body: { code: trimmed } }), setJoinError)
  }

  return (
    <main className="onboarding-page">
      <h1>가족을 연결해 주세요</h1>
      <p className="lead">새 가족을 만들거나, 가족에게 받은 초대 코드를 입력해요.</p>
      <div className="onboarding-grid">
        <form className="card" onSubmit={handleCreate} noValidate>
          <h2>가족 만들기</h2>
          <p className="hint">만든 사람이 가족 관리자가 돼요.</p>
          <label className="field">
            <span className="field-label">가족 이름</span>
            <input
              type="text"
              name="householdName"
              maxLength={50}
              placeholder="예: 우리 가족"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(createError)}
              aria-describedby={createError ? 'create-error' : undefined}
            />
          </label>
          {createError && (
            <p className="field-error" id="create-error" role="alert">
              {createError}
            </p>
          )}
          <button type="submit" className="button button-primary" disabled={busy !== null}>
            {busy === 'create' ? '만드는 중…' : '가족 만들기'}
          </button>
        </form>

        <form className="card" onSubmit={handleJoin} noValidate>
          <h2>초대 코드로 합류</h2>
          <p className="hint">가족 관리자에게 받은 12자리 코드를 입력해요.</p>
          <label className="field">
            <span className="field-label">초대 코드</span>
            <input
              type="text"
              name="inviteCode"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={64}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={Boolean(joinError)}
              aria-describedby={joinError ? 'join-error' : undefined}
            />
          </label>
          {joinError && (
            <p className="field-error" id="join-error" role="alert">
              {joinError}
            </p>
          )}
          <button type="submit" className="button button-primary" disabled={busy !== null}>
            {busy === 'join' ? '합류하는 중…' : '합류하기'}
          </button>
        </form>
      </div>
    </main>
  )
}
