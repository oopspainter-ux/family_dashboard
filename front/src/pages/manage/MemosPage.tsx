import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api.ts'
import { zonedParts } from '../../lib/dashboard.ts'
import type { Memo } from '../../lib/manage.ts'
import { FormMessage, LoadGate, MemberBadge } from './common.tsx'
import { useHouseholdInfo, useLoad, useMembers, useSubmit } from './hooks.ts'

// /manage/memos: 가족 메모 (PRD C-7)
// - 작성자는 서버(DB 트리거)가 로그인한 사람으로 채워요. 탈퇴한 사람의 메모는 "탈퇴한 구성원"으로 보여요.
// - 대시보드 ⑥칸에는 최근 메모 몇 개만 나와요.

const MAX = 500

export default function MemosPage() {
  const { timeZone } = useHouseholdInfo()
  const members = useMembers()
  const memos = useLoad('memos', () => api<{ memos: Memo[] }>('/memos').then((r) => r.memos))
  const [content, setContent] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const save = useSubmit({ content: '메모' })
  const action = useSubmit()

  function resetForm() {
    setEditingId(null)
    setContent('')
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!content.trim()) {
      save.setError('메모를 적어 주세요.')
      return
    }
    const id = editingId
    const ok = await save.submit(async () => {
      if (id) await api(`/memos/${encodeURIComponent(id)}`, { method: 'PATCH', body: { content } })
      else await api('/memos', { method: 'POST', body: { content } })
    }, id ? '메모를 고쳤어요.' : '메모를 남겼어요.')
    if (ok) {
      resetForm()
      memos.reload()
    }
  }

  async function handleDelete(memo: Memo) {
    if (!window.confirm('이 메모를 지울까요?')) return
    const ok = await action.submit(() => api(`/memos/${encodeURIComponent(memo.id)}`, { method: 'DELETE' }), '메모를 지웠어요.')
    if (ok) {
      if (editingId === memo.id) resetForm()
      memos.reload()
    }
  }

  const memberList = members.state.status === 'ready' ? members.state.data : []
  const when = (iso: string) => {
    const p = zonedParts(new Date(iso), timeZone)
    const [, m, d] = p.date.split('-').map(Number)
    return `${m}월 ${d}일 ${p.time}`
  }

  return (
    <main className="manage-main" aria-labelledby="memos-title">
      <h1 id="memos-title">메모</h1>
      <form className="card manage-form" onSubmit={handleSubmit} noValidate aria-label={editingId ? '메모 고치기' : '메모 쓰기'}>
        <h2>{editingId ? '메모 고치기' : '새 메모'}</h2>
        <label className="field">
          <span className="field-label">메모</span>
          <textarea
            className="memo-textarea"
            value={content}
            maxLength={MAX}
            rows={3}
            placeholder="예: 오늘 저녁 7시에 할머니 오세요"
            onChange={(e) => setContent(e.target.value)}
          />
        </label>
        <span className="hint memo-count">
          {content.length}/{MAX}자
        </span>
        <FormMessage error={save.error} done={save.done} />
        <div className="button-row">
          <button type="submit" className="button button-primary" disabled={save.busy}>
            {save.busy ? '저장 중…' : editingId ? '고친 내용 저장' : '메모 남기기'}
          </button>
          {editingId && (
            <button type="button" className="button" onClick={() => (resetForm(), save.clear())}>
              취소
            </button>
          )}
        </div>
      </form>

      <section className="manage-list-section" aria-labelledby="memos-list-title">
        <h2 id="memos-list-title">메모 목록</h2>
        <p className="hint">대시보드에는 최근 메모가 몇 개만 나와요.</p>
        <FormMessage error={action.error} done={action.done} />
        <LoadGate state={memos.state} onRetry={memos.reload}>
          {(list) =>
            list.length === 0 ? (
              <p className="hint">메모가 없어요.</p>
            ) : (
              <ul className="manage-list">
                {list.map((memo) => {
                  const author = memberList.find((m) => m.id === memo.author_member_id)
                  return (
                    <li key={memo.id} className={`manage-item${memo.id === editingId ? ' editing' : ''}`}>
                      <div className="manage-item-body">
                        <span className="memo-content">{memo.content}</span>
                        <span className="manage-item-meta">
                          {memo.author_member_id === null ? (
                            '탈퇴한 구성원'
                          ) : author ? (
                            <MemberBadge member={author} />
                          ) : (
                            '구성원'
                          )}{' '}
                          · {when(memo.created_at)}
                        </span>
                      </div>
                      <div className="manage-item-actions">
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => {
                            setEditingId(memo.id)
                            setContent(memo.content)
                            save.clear()
                            window.scrollTo?.({ top: 0, behavior: 'smooth' })
                          }}
                          aria-label="메모 고치기"
                        >
                          고치기
                        </button>
                        <button
                          type="button"
                          className="button button-secondary button-danger"
                          disabled={action.busy}
                          onClick={() => void handleDelete(memo)}
                          aria-label="메모 지우기"
                        >
                          지우기
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )
          }
        </LoadGate>
      </section>
    </main>
  )
}
