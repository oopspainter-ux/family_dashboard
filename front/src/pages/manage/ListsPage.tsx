import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api.ts'
import type { ListItem } from '../../lib/manage.ts'
import { FormMessage, LoadGate } from './common.tsx'
import { useLoad, useSubmit } from './hooks.ts'

// /manage/lists: 장보기·공용 할 일 (PRD C-6)
// - 대시보드 ⑤칸에 나오고, 대시보드에서도 바로 체크할 수 있어요.
// - 다 한 항목은 아래로 내려가요(서버 정렬: done → created_at).

type ListType = ListItem['list_type']
const TYPES: { value: ListType; label: string; placeholder: string }[] = [
  { value: 'shopping', label: '장보기', placeholder: '예: 우유 2개' },
  { value: 'todo', label: '공용 할 일', placeholder: '예: 택배 반품 보내기' },
]
const LABELS = { title: '항목', list_type: '목록 종류' }

export default function ListsPage() {
  const items = useLoad('lists', () => api<{ items: ListItem[] }>('/lists').then((r) => r.items))
  const [listType, setListType] = useState<ListType>('shopping')
  const [title, setTitle] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const save = useSubmit(LABELS)
  const action = useSubmit()

  function resetForm() {
    setEditingId(null)
    setTitle('')
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim()) {
      save.setError('항목을 적어 주세요.')
      return
    }
    const id = editingId
    const body = { list_type: listType, title }
    const ok = await save.submit(async () => {
      if (id) await api(`/lists/${encodeURIComponent(id)}`, { method: 'PATCH', body })
      else await api('/lists', { method: 'POST', body })
    }, id ? '항목을 고쳤어요.' : '목록에 넣었어요.')
    if (ok) {
      resetForm()
      items.reload()
    }
  }

  async function toggleDone(item: ListItem) {
    const ok = await action.submit(() =>
      api(`/lists/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { done: !item.done } }),
    )
    if (ok) items.reload()
  }

  async function handleDelete(item: ListItem) {
    const ok = await action.submit(() => api(`/lists/${encodeURIComponent(item.id)}`, { method: 'DELETE' }), `"${item.title}"을(를) 지웠어요.`)
    if (ok) {
      if (editingId === item.id) resetForm()
      items.reload()
    }
  }

  async function clearDone(type: ListType, done: ListItem[]) {
    const label = TYPES.find((t) => t.value === type)?.label
    if (!window.confirm(`${label}에서 다 한 항목 ${done.length}개를 지울까요?`)) return
    const ok = await action.submit(async () => {
      for (const item of done) await api(`/lists/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
    }, `다 한 항목 ${done.length}개를 지웠어요.`)
    items.reload()
    if (ok && editingId && done.some((d) => d.id === editingId)) resetForm()
  }

  const current = TYPES.find((t) => t.value === listType) ?? TYPES[0]

  return (
    <main className="manage-main" aria-labelledby="lists-title">
      <h1 id="lists-title">장보기·할 일</h1>
      <form className="card manage-form" onSubmit={handleSubmit} noValidate aria-label={editingId ? '항목 고치기' : '항목 추가'}>
        <h2>{editingId ? '항목 고치기' : '새 항목'}</h2>
        <fieldset className="radio-row">
          <legend className="field-label">목록</legend>
          {TYPES.map((t) => (
            <label key={t.value}>
              <input type="radio" name="list-type" checked={listType === t.value} onChange={() => setListType(t.value)} />
              {t.label}
            </label>
          ))}
        </fieldset>
        <div className="inline-form">
          <label className="field grow">
            <span className="field-label">항목</span>
            <input value={title} maxLength={100} placeholder={current.placeholder} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <button type="submit" className="button button-primary" disabled={save.busy}>
            {save.busy ? '저장 중…' : editingId ? '고친 내용 저장' : '넣기'}
          </button>
          {editingId && (
            <button type="button" className="button" onClick={() => (resetForm(), save.clear())}>
              취소
            </button>
          )}
        </div>
        <FormMessage error={save.error} done={save.done} />
      </form>

      <FormMessage error={action.error} done={action.done} />
      <LoadGate state={items.state} onRetry={items.reload}>
        {(list) => (
          <div className="lists-columns">
            {TYPES.map((t) => {
              const mine = list.filter((i) => i.list_type === t.value)
              const done = mine.filter((i) => i.done)
              return (
                <section key={t.value} className="manage-list-section" aria-labelledby={`list-${t.value}`}>
                  <h2 id={`list-${t.value}`}>
                    {t.label} <span className="hint">({mine.length - done.length}개 남음)</span>
                  </h2>
                  {mine.length === 0 ? (
                    <p className="hint">비어 있어요.</p>
                  ) : (
                    <ul className="manage-list compact">
                      {mine.map((item) => (
                        <li key={item.id} className={`manage-item${item.done ? ' inactive' : ''}${item.id === editingId ? ' editing' : ''}`}>
                          <label className="check-row manage-item-body">
                            <input
                              type="checkbox"
                              checked={item.done}
                              disabled={action.busy}
                              onChange={() => void toggleDone(item)}
                              aria-label={`${item.title} ${item.done ? '다시 할 일로' : '다 했어요'}`}
                            />
                            <span className={item.done ? 'done-text' : undefined}>{item.title}</span>
                          </label>
                          <div className="manage-item-actions">
                            <button
                              type="button"
                              className="button button-secondary"
                              onClick={() => {
                                setEditingId(item.id)
                                setListType(item.list_type)
                                setTitle(item.title)
                                save.clear()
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
                  )}
                  {done.length > 0 && (
                    <div>
                      <button type="button" className="button button-secondary" disabled={action.busy} onClick={() => void clearDone(t.value, done)}>
                        다 한 항목 지우기 ({done.length})
                      </button>
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </LoadGate>
    </main>
  )
}
