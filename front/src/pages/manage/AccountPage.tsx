import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../../auth/authContext.ts'
import { api } from '../../lib/api.ts'
import { leaveOutcome, type FullMember } from '../../lib/manage.ts'
import { FormMessage, LoadGate } from './common.tsx'
import { useHouseholdInfo, useMembers, useSubmit } from './hooks.ts'

// /manage/account: 계정 탈퇴, 관리자의 가족 삭제 (PRD A-7, A-8, TS §6.5)
// - 처음에는 버튼만 보이고, 누르면 무엇이 지워지는지 안내 + 확인 문구 칸이 열려요. "취소"를 누르면 아무 요청도 보내지 않아요.
// - 탈퇴: "탈퇴합니다" 입력 → DELETE /me → 이 기기 로그아웃 → 로그인 화면
// - 가족 삭제(관리자만 보임): 가족 이름 입력 → DELETE /household → /me 다시 불러오기 → 가드가 온보딩 화면으로 보내요.

const LEAVE_PHRASE = '탈퇴합니다'

export default function AccountPage() {
  const { isAdmin } = useHouseholdInfo()
  const members = useMembers()
  const { meState } = useAuth()
  const me = meState.status === 'ready' ? meState.me : null

  return (
    <main className="manage-main" aria-labelledby="account-title">
      <h1 id="account-title">계정</h1>
      {me && (
        <p className="setting-value">
          {me.member?.display_name} · {me.user.email}
        </p>
      )}
      <LoadGate state={members.state} onRetry={members.reload}>
        {(list) => <LeaveSection members={list} />}
      </LoadGate>
      {isAdmin && me?.household && <DeleteHouseholdSection householdName={me.household.name} />}
    </main>
  )
}

function LeaveSection({ members }: { members: FullMember[] }) {
  const { meState, signOut } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [phrase, setPhrase] = useState('')
  const leave = useSubmit({ confirm: '확인 문구' })
  const meMember = meState.status === 'ready' ? meState.me.member : null
  const myRow = members.find((m) => m.id === meMember?.id)
  const outcome = myRow ? leaveOutcome(myRow, members) : { kind: 'left' as const }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (phrase.trim() !== LEAVE_PHRASE) return leave.setError(`확인 문구로 "${LEAVE_PHRASE}"를 정확히 입력해 주세요.`)
    const ok = await leave.submit(() => api('/me', { method: 'DELETE', body: { confirm: LEAVE_PHRASE } }))
    if (ok) {
      await signOut()
      navigate('/login', { replace: true })
    }
  }

  function cancel() {
    setOpen(false)
    setPhrase('')
    leave.clear()
  }

  return (
    <section className="card manage-section danger-zone" aria-labelledby="leave-title">
      <h2 id="leave-title">계정 탈퇴</h2>
      {!open ? (
        <>
          <p className="hint">내 계정을 지우고 가족에서 나가요.</p>
          <div className="button-row">
            <button type="button" className="button button-secondary button-danger" onClick={() => setOpen(true)}>
              계정 탈퇴…
            </button>
          </div>
        </>
      ) : (
        <form className="manage-form" onSubmit={handleSubmit} noValidate aria-label="계정 탈퇴 확인">
          <p className="danger-heading">탈퇴하면 이렇게 돼요. 되돌릴 수 없어요.</p>
          <ul className="danger-list">
            <li>내 계정(이메일·비밀번호)이 지워져서 다시 로그인할 수 없어요. 다른 기기의 로그인도 끊겨요.</li>
            {outcome.kind !== 'household_deleted' && (
              <>
                <li>내 구글 캘린더 연결이 지워지고, 내 일정은 "가족 전체" 일정으로 남아요.</li>
                <li>내가 쓴 메모와 올린 사진은 남고, 작성자는 "탈퇴한 구성원"으로 보여요.</li>
              </>
            )}
            {outcome.kind === 'transferred' && (
              <li>
                <strong>가족 관리자는 {outcome.to}님에게 넘어가요.</strong>
              </li>
            )}
            {outcome.kind === 'household_deleted' && (
              <li>
                <strong>남는 보호자가 없어서 가족 전체가 함께 지워져요.</strong> 아이 프로필, 일정, 시간표, 할 일, 메모, 사진 등 가족의 모든 정보와 사진
                파일이 지워져요.
              </li>
            )}
          </ul>
          <label className="field">
            <span className="field-label">계속하려면 "{LEAVE_PHRASE}"를 입력하세요</span>
            <input value={phrase} autoComplete="off" onChange={(e) => setPhrase(e.target.value)} />
          </label>
          <FormMessage error={leave.error} />
          <div className="button-row">
            <button type="submit" className="button button-primary button-danger-fill" disabled={leave.busy || phrase.trim() !== LEAVE_PHRASE}>
              {leave.busy ? '탈퇴하는 중…' : '탈퇴하기'}
            </button>
            <button type="button" className="button" onClick={cancel} disabled={leave.busy}>
              취소
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

function DeleteHouseholdSection({ householdName }: { householdName: string }) {
  const { reloadMe } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const remove = useSubmit({ name: '가족 이름' })
  const matches = name.trim() === householdName.trim()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!matches) return remove.setError('가족 이름이 맞지 않아요. 정확히 다시 입력해 주세요.')
    const ok = await remove.submit(() => api('/household', { method: 'DELETE', body: { name: name.trim() } }))
    if (ok) {
      await reloadMe()
      navigate('/onboarding', { replace: true })
    }
  }

  function cancel() {
    setOpen(false)
    setName('')
    remove.clear()
  }

  return (
    <section className="card manage-section danger-zone" aria-labelledby="delete-household-title">
      <h2 id="delete-household-title">가족 삭제 (관리자)</h2>
      {!open ? (
        <>
          <p className="hint">가족과 가족의 모든 정보를 지워요.</p>
          <div className="button-row">
            <button type="button" className="button button-secondary button-danger" onClick={() => setOpen(true)}>
              가족 삭제…
            </button>
          </div>
        </>
      ) : (
        <form className="manage-form" onSubmit={handleSubmit} noValidate aria-label="가족 삭제 확인">
          <p className="danger-heading">가족을 지우면 이렇게 돼요. 되돌릴 수 없어요.</p>
          <ul className="danger-list">
            <li>일정, 구글 캘린더 연결, 아이 프로필(학교 연결 포함)·시간표·준비물·학원, 할 일·포인트, 저녁 메뉴, 장보기·할 일 목록, 메모, 기념일이 모두 지워져요.</li>
            <li>가족사진 파일이 모두 지워져요.</li>
            <li>쓰지 않은 초대 코드도 더는 쓸 수 없어요.</li>
            <li>보호자들의 계정(나 포함)은 남아요. 다음에 로그인하면 새 가족을 만들거나 초대 코드로 합류하는 화면이 나와요.</li>
          </ul>
          <label className="field">
            <span className="field-label">계속하려면 가족 이름 "{householdName}"을(를) 그대로 입력하세요</span>
            <input value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          </label>
          <FormMessage error={remove.error} />
          <div className="button-row">
            <button type="submit" className="button button-primary button-danger-fill" disabled={remove.busy || !matches}>
              {remove.busy ? '지우는 중…' : '가족 삭제'}
            </button>
            <button type="button" className="button" onClick={cancel} disabled={remove.busy}>
              취소
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
