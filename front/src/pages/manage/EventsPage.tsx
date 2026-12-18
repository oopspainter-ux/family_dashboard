import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api.ts'
import { dateLabel, todayIn } from '../../lib/dashboard.ts'
import {
  eventToForm,
  eventWhenLabel,
  formToEventBody,
  mondayOf,
  zonedToIso,
  type AppEvent,
  type EventFormValue,
  type FullMember,
} from '../../lib/manage.ts'
import { FormMessage, LoadGate, MemberBadge } from './common.tsx'
import { useHouseholdInfo, useLoad, useMembers, useSubmit } from './hooks.ts'

// /manage/events: 일정 추가·수정·삭제 (PRD C-1: 구성원 선택, 종일·시간 지정)
// 시각은 가족 시간대 기준으로 입력·표시해요. 이번 주 월요일 이후에 끝나는 일정만 보여 줘요(대시보드 ②칸과 같은 범위부터).

const LABELS = { title: '일정 제목', starts_at: '시작', ends_at: '끝', member_id: '누구 일정' }

function emptyForm(today: string): EventFormValue {
  return { title: '', member_id: '', all_day: false, start_date: today, start_time: '09:00', end_date: today, end_time: '10:00' }
}

export default function EventsPage() {
  const { timeZone } = useHouseholdInfo()
  const today = todayIn(timeZone)
  const from = zonedToIso(mondayOf(today), '00:00', timeZone)
  const members = useMembers()
  const eventsPath = `/events?from=${encodeURIComponent(from)}`
  const events = useLoad(eventsPath, () => api<{ events: AppEvent[] }>(eventsPath).then((r) => r.events))

  const [form, setForm] = useState<EventFormValue>(() => emptyForm(today))
  const [editingId, setEditingId] = useState<string | null>(null)
  const save = useSubmit(LABELS)
  const remove = useSubmit()

  const set = (patch: Partial<EventFormValue>) => setForm((f) => ({ ...f, ...patch }))

  function startEdit(event: AppEvent) {
    setEditingId(event.id)
    setForm(eventToForm(event, timeZone))
    save.clear()
    remove.clear()
    window.scrollTo?.({ top: 0, behavior: 'smooth' })
  }

  function cancelEdit() {
    setEditingId(null)
    setForm(emptyForm(today))
    save.clear()
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const result = formToEventBody(form, timeZone)
    if (!result.ok) {
      save.setError(result.message)
      return
    }
    const id = editingId
    const ok = await save.submit(async () => {
      if (id) await api(`/events/${encodeURIComponent(id)}`, { method: 'PATCH', body: result.body })
      else await api('/events', { method: 'POST', body: result.body })
    }, id ? '일정을 고쳤어요.' : '일정을 추가했어요.')
    if (ok) {
      setEditingId(null)
      setForm((f) => ({ ...emptyForm(today), start_date: f.start_date, end_date: f.start_date }))
      events.reload()
    }
  }

  async function handleDelete(event: AppEvent) {
    if (!window.confirm(`"${event.title}" 일정을 지울까요?`)) return
    const ok = await remove.submit(() => api(`/events/${encodeURIComponent(event.id)}`, { method: 'DELETE' }), '일정을 지웠어요.')
    if (ok) {
      if (editingId === event.id) cancelEdit()
      events.reload()
    }
  }

  return (
    <main className="manage-main" aria-labelledby="events-title">
      <h1 id="events-title">일정</h1>

      <form className="card manage-form" onSubmit={handleSubmit} noValidate aria-label={editingId ? '일정 고치기' : '일정 추가'}>
        <h2>{editingId ? '일정 고치기' : '새 일정'}</h2>
        <label className="field">
          <span className="field-label">제목</span>
          <input value={form.title} maxLength={100} onChange={(e) => set({ title: e.target.value })} required />
        </label>
        <label className="field">
          <span className="field-label">누구 일정</span>
          <select value={form.member_id} onChange={(e) => set({ member_id: e.target.value })}>
            <option value="">가족 전체</option>
            {members.state.status === 'ready' &&
              members.state.data.map((m: FullMember) => (
                <option key={m.id} value={m.id}>
                  {m.display_name}
                </option>
              ))}
          </select>
        </label>
        <label className="check-row">
          <input type="checkbox" checked={form.all_day} onChange={(e) => set({ all_day: e.target.checked })} />
          종일
        </label>
        <div className="field-row">
          <label className="field">
            <span className="field-label">시작 날짜</span>
            <input
              type="date"
              value={form.start_date}
              onChange={(e) => {
                const start = e.target.value
                set({ start_date: start, end_date: !form.end_date || form.end_date < start ? start : form.end_date })
              }}
            />
          </label>
          {!form.all_day && (
            <label className="field">
              <span className="field-label">시작 시간</span>
              <input type="time" value={form.start_time} onChange={(e) => set({ start_time: e.target.value })} />
            </label>
          )}
        </div>
        <div className="field-row">
          <label className="field">
            <span className="field-label">끝 날짜</span>
            <input type="date" value={form.end_date} min={form.start_date} onChange={(e) => set({ end_date: e.target.value })} />
          </label>
          {!form.all_day && (
            <label className="field">
              <span className="field-label">끝 시간</span>
              <input type="time" value={form.end_time} onChange={(e) => set({ end_time: e.target.value })} />
            </label>
          )}
        </div>
        <FormMessage error={save.error} done={save.done} />
        <div className="button-row">
          <button type="submit" className="button button-primary" disabled={save.busy}>
            {save.busy ? '저장 중…' : editingId ? '고친 내용 저장' : '일정 추가'}
          </button>
          {editingId && (
            <button type="button" className="button" onClick={cancelEdit}>
              취소
            </button>
          )}
        </div>
      </form>

      <section className="manage-list-section" aria-labelledby="events-list-title">
        <h2 id="events-list-title">이번 주부터의 일정</h2>
        <FormMessage error={remove.error} done={remove.done} />
        <LoadGate state={events.state} onRetry={() => events.reload()}>
          {(list) => {
            const memberById = new Map(members.state.status === 'ready' ? members.state.data.map((m) => [m.id, m]) : [])
            const sorted = [...list].sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.title.localeCompare(b.title))
            if (sorted.length === 0) return <p className="hint">등록한 일정이 없어요.</p>
            return (
              <ul className="manage-list">
                {sorted.map((event) => (
                  <li key={event.id} className={event.id === editingId ? 'manage-item editing' : 'manage-item'}>
                    <div className="manage-item-body">
                      <strong>{event.title}</strong>
                      <span className="manage-item-meta">
                        <MemberBadge member={event.member_id ? (memberById.get(event.member_id) ?? null) : null} />
                        {' · '}
                        {eventWhenLabel(event, timeZone, dateLabel)}
                      </span>
                    </div>
                    <div className="manage-item-actions">
                      <button type="button" className="button button-secondary" onClick={() => startEdit(event)} aria-label={`${event.title} 고치기`}>
                        고치기
                      </button>
                      <button
                        type="button"
                        className="button button-secondary button-danger"
                        onClick={() => void handleDelete(event)}
                        disabled={remove.busy}
                        aria-label={`${event.title} 지우기`}
                      >
                        지우기
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          }}
        </LoadGate>
      </section>
    </main>
  )
}
