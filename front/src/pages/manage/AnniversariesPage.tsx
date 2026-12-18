import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api.ts'
import { dateLabel } from '../../lib/dashboard.ts'
import type { Anniversary } from '../../lib/manage.ts'
import { FormMessage, LoadGate } from './common.tsx'
import { useLoad, useSubmit } from './hooks.ts'

// /manage/anniversaries: 기념일 (PRD C-7)
// - "매년 반복"이면 해마다 같은 날(생일·결혼기념일), 아니면 그 날짜 한 번만이에요.
// - 대시보드 ⑥칸에 다가오는 기념일이 D-day로 나와요.

type Form = { title: string; date: string; repeats_yearly: boolean }
const EMPTY: Form = { title: '', date: '', repeats_yearly: true }
const LABELS = { title: '기념일 이름', date: '날짜', repeats_yearly: '매년 반복' }

export default function AnniversariesPage() {
  const items = useLoad('anniversaries', () =>
    api<{ anniversaries: Anniversary[] }>('/anniversaries').then((r) => r.anniversaries),
  )
  const [form, setForm] = useState<Form>(EMPTY)
  const [editingId, setEditingId] = useState<string | null>(null)
  const save = useSubmit(LABELS)
  const action = useSubmit()

  function resetForm() {
    setEditingId(null)
    setForm(EMPTY)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!form.title.trim()) return save.setError('기념일 이름을 적어 주세요.')
    if (!form.date) return save.setError('날짜를 골라 주세요.')
    const id = editingId
    const ok = await save.submit(async () => {
      if (id) await api(`/anniversaries/${encodeURIComponent(id)}`, { method: 'PATCH', body: form })
      else await api('/anniversaries', { method: 'POST', body: form })
    }, id ? '기념일을 고쳤어요.' : '기념일을 넣었어요.')
    if (ok) {
      resetForm()
      items.reload()
    }
  }

  async function handleDelete(item: Anniversary) {
    if (!window.confirm(`"${item.title}" 기념일을 지울까요?`)) return
    const ok = await action.submit(() => api(`/anniversaries/${encodeURIComponent(item.id)}`, { method: 'DELETE' }), '기념일을 지웠어요.')
    if (ok) {
      if (editingId === item.id) resetForm()
      items.reload()
    }
  }

  return (
    <main className="manage-main" aria-labelledby="anniversaries-title">
      <h1 id="anniversaries-title">기념일</h1>
      <form className="card manage-form" onSubmit={handleSubmit} noValidate aria-label={editingId ? '기념일 고치기' : '기념일 추가'}>
        <h2>{editingId ? '기념일 고치기' : '새 기념일'}</h2>
        <div className="field-row">
          <label className="field">
            <span className="field-label">기념일 이름</span>
            <input value={form.title} maxLength={50} placeholder="예: 첫째 생일" onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
          </label>
          <label className="field">
            <span className="field-label">날짜</span>
            <input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
          </label>
        </div>
        <label className="check-row">
          <input type="checkbox" checked={form.repeats_yearly} onChange={(e) => setForm((f) => ({ ...f, repeats_yearly: e.target.checked }))} />
          매년 반복 (생일·결혼기념일처럼)
        </label>
        <FormMessage error={save.error} done={save.done} />
        <div className="button-row">
          <button type="submit" className="button button-primary" disabled={save.busy}>
            {save.busy ? '저장 중…' : editingId ? '고친 내용 저장' : '기념일 추가'}
          </button>
          {editingId && (
            <button type="button" className="button" onClick={() => (resetForm(), save.clear())}>
              취소
            </button>
          )}
        </div>
      </form>

      <section className="manage-list-section" aria-labelledby="anniversaries-list-title">
        <h2 id="anniversaries-list-title">기념일 목록</h2>
        <FormMessage error={action.error} done={action.done} />
        <LoadGate state={items.state} onRetry={items.reload}>
          {(list) =>
            list.length === 0 ? (
              <p className="hint">기념일이 없어요.</p>
            ) : (
              <ul className="manage-list">
                {list.map((item) => (
                  <li key={item.id} className={`manage-item${item.id === editingId ? ' editing' : ''}`}>
                    <div className="manage-item-body">
                      <strong>{item.title}</strong>
                      <span className="manage-item-meta">
                        {item.repeats_yearly
                          ? `매년 ${dateLabel(item.date).replace(/ \(.\)$/, '')} (${item.date.slice(0, 4)}년부터)`
                          : `${item.date.slice(0, 4)}년 ${dateLabel(item.date)} 한 번`}
                      </span>
                    </div>
                    <div className="manage-item-actions">
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => {
                          setEditingId(item.id)
                          setForm({ title: item.title, date: item.date, repeats_yearly: item.repeats_yearly })
                          save.clear()
                          window.scrollTo?.({ top: 0, behavior: 'smooth' })
                        }}
                        aria-label={`${item.title} 고치기`}
                      >
                        고치기
                      </button>
                      <button
                        type="button"
                        className="button button-secondary button-danger"
                        disabled={action.busy}
                        onClick={() => void handleDelete(item)}
                        aria-label={`${item.title} 지우기`}
                      >
                        지우기
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        </LoadGate>
      </section>
    </main>
  )
}
