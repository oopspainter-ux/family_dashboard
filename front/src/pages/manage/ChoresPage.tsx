import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api.ts'
import { weekdaysLabel, type Chore, type FullMember } from '../../lib/manage.ts'
import { FormMessage, LoadGate, MemberBadge, WeekdayChecks } from './common.tsx'
import { useLoad, useMembers, useSubmit, type LoadState } from './hooks.ts'

// /manage/chores: 아이 할 일 템플릿과 포인트 (PRD C-4)
// - 고른 요일마다 대시보드 ③칸에 체크 버튼으로 나와요. "쉬기"로 바꾸면 지우지 않고 잠시 안 보이게 해요.
// - 포인트 합계는 체크 기록(chore_completions)에서 계산해서, 템플릿 포인트를 바꿔도 이미 받은 포인트는 그대로예요.

type ChoreForm = { member_id: string; title: string; points: number; weekdays: number[]; active: boolean }
const LABELS = { title: '할 일', points: '포인트', weekdays: '요일', member_id: '아이' }

export default function ChoresPage() {
  const members = useMembers()
  const chores = useLoad('chores', () => api<{ chores: Chore[] }>('/chores').then((r) => r.chores))

  return (
    <main className="manage-main" aria-labelledby="chores-title">
      <h1 id="chores-title">할 일</h1>
      <LoadGate state={members.state} onRetry={() => members.reload()}>
        {(list) => {
          const kids = list.filter((m) => m.role === 'child')
          if (kids.length === 0) {
            return <p className="hint">아이 프로필이 있어야 할 일을 만들 수 있어요. "아이" 화면에서 먼저 추가해 주세요.</p>
          }
          return (
            <ChoresEditor
              kids={kids}
              state={chores.state}
              reload={chores.reload}
            />
          )
        }}
      </LoadGate>
    </main>
  )
}

function ChoresEditor({
  kids,
  state,
  reload,
}: {
  kids: FullMember[]
  state: LoadState<Chore[]>
  reload: () => void
}) {
  const empty = (memberId: string): ChoreForm => ({ member_id: memberId, title: '', points: 1, weekdays: [1, 2, 3, 4, 5, 6, 7], active: true })
  const [form, setForm] = useState<ChoreForm>(() => empty(kids[0].id))
  const [editingId, setEditingId] = useState<string | null>(null)
  const save = useSubmit(LABELS)
  const action = useSubmit()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!Number.isInteger(form.points) || form.points < 0 || form.points > 100) {
      save.setError('포인트는 0부터 100까지의 정수로 적어 주세요.')
      return
    }
    if (form.weekdays.length === 0) {
      save.setError('요일을 하나 이상 골라 주세요.')
      return
    }
    const id = editingId
    const ok = await save.submit(async () => {
      if (id) await api(`/chores/${encodeURIComponent(id)}`, { method: 'PATCH', body: form })
      else await api('/chores', { method: 'POST', body: form })
    }, id ? '할 일을 고쳤어요.' : '할 일을 추가했어요.')
    if (ok) {
      setEditingId(null)
      setForm((f) => ({ ...empty(f.member_id) }))
      reload()
    }
  }

  async function toggleActive(chore: Chore) {
    const ok = await action.submit(
      () => api(`/chores/${encodeURIComponent(chore.id)}`, { method: 'PATCH', body: { active: !chore.active } }),
      chore.active ? `"${chore.title}"을(를) 쉬게 했어요.` : `"${chore.title}"을(를) 다시 시작했어요.`,
    )
    if (ok) reload()
  }

  async function handleDelete(chore: Chore) {
    if (!window.confirm(`"${chore.title}" 할 일을 지울까요? 이 할 일로 받은 포인트 기록도 함께 지워져요.`)) return
    const ok = await action.submit(() => api(`/chores/${encodeURIComponent(chore.id)}`, { method: 'DELETE' }), '할 일을 지웠어요.')
    if (ok) {
      if (editingId === chore.id) {
        setEditingId(null)
        setForm(empty(kids[0].id))
      }
      reload()
    }
  }

  return (
    <>
      <form className="card manage-form" onSubmit={handleSubmit} noValidate aria-label={editingId ? '할 일 고치기' : '할 일 추가'}>
        <h2>{editingId ? '할 일 고치기' : '새 할 일'}</h2>
        <label className="field">
          <span className="field-label">아이</span>
          <select value={form.member_id} onChange={(e) => setForm((f) => ({ ...f, member_id: e.target.value }))}>
            {kids.map((k) => (
              <option key={k.id} value={k.id}>
                {k.display_name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">할 일</span>
          <input value={form.title} maxLength={100} placeholder="예: 책 30분 읽기" onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
        </label>
        <label className="field narrow">
          <span className="field-label">포인트 (0~100)</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            value={Number.isNaN(form.points) ? '' : form.points}
            onChange={(e) => setForm((f) => ({ ...f, points: e.target.value === '' ? Number.NaN : Number(e.target.value) }))}
          />
        </label>
        <WeekdayChecks legend="요일" value={form.weekdays} onChange={(weekdays) => setForm((f) => ({ ...f, weekdays }))} />
        <FormMessage error={save.error} done={save.done} />
        <div className="button-row">
          <button type="submit" className="button button-primary" disabled={save.busy}>
            {save.busy ? '저장 중…' : editingId ? '고친 내용 저장' : '할 일 추가'}
          </button>
          {editingId && (
            <button type="button" className="button" onClick={() => (setEditingId(null), setForm(empty(kids[0].id)), save.clear())}>
              취소
            </button>
          )}
        </div>
      </form>

      <section className="manage-list-section" aria-labelledby="chores-list-title">
        <h2 id="chores-list-title">할 일 목록</h2>
        <FormMessage error={action.error} done={action.done} />
        <LoadGate state={state} onRetry={reload}>
          {(list) =>
            kids.map((kid) => {
              const mine = list.filter((c) => c.member_id === kid.id).sort((a, b) => Number(b.active) - Number(a.active) || a.title.localeCompare(b.title))
              return (
                <div key={kid.id} className="chores-kid">
                  <h3>
                    <MemberBadge member={kid} />
                  </h3>
                  {mine.length === 0 ? (
                    <p className="hint">할 일이 없어요.</p>
                  ) : (
                    <ul className="manage-list">
                      {mine.map((chore) => (
                        <li key={chore.id} className={`manage-item${chore.active ? '' : ' inactive'}${chore.id === editingId ? ' editing' : ''}`}>
                          <div className="manage-item-body">
                            <strong>{chore.title}</strong>
                            <span className="manage-item-meta">
                              ⭐ {chore.points}점 · {weekdaysLabel(chore.weekdays)}
                              {!chore.active && ' · 쉬는 중'}
                            </span>
                          </div>
                          <div className="manage-item-actions">
                            <button
                              type="button"
                              className="button button-secondary"
                              onClick={() => {
                                setEditingId(chore.id)
                                setForm({ member_id: chore.member_id, title: chore.title, points: chore.points, weekdays: chore.weekdays, active: chore.active })
                                save.clear()
                                window.scrollTo?.({ top: 0, behavior: 'smooth' })
                              }}
                              aria-label={`${chore.title} 고치기`}
                            >
                              고치기
                            </button>
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={action.busy}
                              onClick={() => void toggleActive(chore)}
                              aria-label={chore.active ? `${chore.title} 쉬기` : `${chore.title} 다시 시작`}
                            >
                              {chore.active ? '쉬기' : '다시 시작'}
                            </button>
                            <button
                              type="button"
                              className="button button-secondary button-danger"
                              disabled={action.busy}
                              onClick={() => void handleDelete(chore)}
                              aria-label={`${chore.title} 지우기`}
                            >
                              지우기
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })
          }
        </LoadGate>
      </section>
    </>
  )
}
