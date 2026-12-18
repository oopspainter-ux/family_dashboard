import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api.ts'
import { dateLabel, shortTime, todayIn, weekdayLabel } from '../../lib/dashboard.ts'
import { WEEKDAYS, type Academy, type FullMember, type School, type Supply, type TimetableEntry } from '../../lib/manage.ts'
import { FormMessage, LoadGate, MemberBadge, WeekdaySelect } from './common.tsx'
import { useHouseholdInfo, useLoad, useMembers, useSubmit } from './hooks.ts'

// /manage/kids: 아이 프로필별 시간표·준비물·학원, 학교 검색·연결 (PRD C-2, C-3, C-10)
// - 아이 프로필(계정 없는 구성원)만 골라요. 시간표 등은 서버가 아이인지 확인하지 않아서 화면에서 막아요(WU-05 메모).
// - 학교 연결·아이 추가는 관리자만 할 수 있어요(서버·DB 규칙과 같아요). 보호자에게는 안내만 보여 줘요.

export default function KidsPage() {
  const { isAdmin } = useHouseholdInfo()
  const members = useMembers()
  const [selectedId, setSelectedId] = useState<string | null>(null)

  return (
    <main className="manage-main" aria-labelledby="kids-title">
      <h1 id="kids-title">아이</h1>
      <LoadGate state={members.state} onRetry={() => members.reload()}>
        {(list) => {
          const kids = list.filter((m) => m.role === 'child')
          const kid = kids.find((k) => k.id === selectedId) ?? kids[0] ?? null
          return (
            <>
              {kids.length > 0 && (
                <div className="kid-tabs" role="tablist" aria-label="아이 고르기">
                  {kids.map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      role="tab"
                      aria-selected={k.id === kid?.id}
                      className={k.id === kid?.id ? 'kid-tab active' : 'kid-tab'}
                      onClick={() => setSelectedId(k.id)}
                    >
                      <MemberBadge member={k} />
                    </button>
                  ))}
                </div>
              )}
              {kids.length === 0 && <p className="hint">아직 아이 프로필이 없어요.</p>}
              {isAdmin ? (
                <AddChild
                  onAdded={(id) => {
                    setSelectedId(id)
                    members.reload()
                  }}
                />
              ) : (
                kids.length === 0 && <p className="hint">아이 프로필은 가족 관리자가 추가할 수 있어요.</p>
              )}
              {kid && (
                <div className="kid-sections" key={kid.id}>
                  <SchoolSection kid={kid} isAdmin={isAdmin} onChanged={() => members.reload()} />
                  <TimetableSection kid={kid} />
                  <SuppliesSection kid={kid} />
                  <AcademiesSection kid={kid} />
                </div>
              )}
            </>
          )
        }}
      </LoadGate>
    </main>
  )
}

// ------------------------------------------------------------ 아이 추가 (관리자)
function AddChild({ onAdded }: { onAdded: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const save = useSubmit({ display_name: '이름' })

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    let newId = ''
    const ok = await save.submit(async () => {
      const r = await api<{ member: FullMember }>('/members', { method: 'POST', body: { display_name: name } })
      newId = r.member.id
    }, '아이 프로필을 추가했어요.')
    if (ok) {
      setName('')
      setOpen(false)
      onAdded(newId)
    }
  }

  if (!open) {
    return (
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => setOpen(true)}>
          + 아이 프로필 추가
        </button>
        <FormMessage error={null} done={save.done} />
      </div>
    )
  }
  return (
    <form className="card manage-form" onSubmit={handleSubmit} noValidate aria-label="아이 프로필 추가">
      <label className="field">
        <span className="field-label">아이 이름</span>
        <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="hint">색은 자동으로 정해져요. 색 바꾸기는 가족 설정에서 할 수 있어요.</p>
      <FormMessage error={save.error} />
      <div className="button-row">
        <button type="submit" className="button button-primary" disabled={save.busy}>
          추가
        </button>
        <button type="button" className="button" onClick={() => (setOpen(false), save.clear())}>
          취소
        </button>
      </div>
    </form>
  )
}

// ------------------------------------------------------------ 학교 (C-10)
function SchoolSection({ kid, isAdmin, onChanged }: { kid: FullMember; isAdmin: boolean; onChanged: () => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<School[] | null>(null)
  const search = useSubmit({ q: '학교 이름' })
  const save = useSubmit()

  async function handleSearch(e: FormEvent) {
    e.preventDefault()
    setResults(null)
    await search.submit(async () => {
      const r = await api<{ schools: School[] }>(`/schools?q=${encodeURIComponent(query.trim())}`)
      setResults(r.schools)
    })
  }

  async function connect(school: School | null) {
    const body = school
      ? { neis_office_code: school.neis_office_code, neis_school_code: school.neis_school_code, school_name: school.school_name }
      : { neis_office_code: null, neis_school_code: null, school_name: null }
    const ok = await save.submit(
      () => api(`/members/${encodeURIComponent(kid.id)}`, { method: 'PATCH', body }),
      school ? `${school.school_name}에 연결했어요.` : '학교 연결을 끊었어요.',
    )
    if (ok) {
      setResults(null)
      setQuery('')
      onChanged()
    }
  }

  return (
    <section className="card manage-section" aria-labelledby={`school-${kid.id}`}>
      <h2 id={`school-${kid.id}`}>학교 (급식 조회용)</h2>
      <p>
        {kid.school_name ? (
          <>
            연결된 학교: <strong>{kid.school_name}</strong>
          </>
        ) : (
          '연결된 학교가 없어요. 학교를 연결하면 대시보드에 오늘 급식이 나와요.'
        )}
      </p>
      <FormMessage error={save.error} done={save.done} />
      {!isAdmin ? (
        <p className="hint">학교 연결은 가족 관리자가 할 수 있어요.</p>
      ) : (
        <>
          {kid.school_name && (
            <div className="button-row">
              <button type="button" className="button button-secondary button-danger" disabled={save.busy} onClick={() => void connect(null)}>
                학교 연결 끊기
              </button>
            </div>
          )}
          <form className="inline-form" onSubmit={handleSearch} noValidate role="search" aria-label="학교 검색">
            <label className="field grow">
              <span className="field-label">학교 이름으로 검색</span>
              <input value={query} maxLength={50} placeholder="예: 서울초등학교" onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button type="submit" className="button" disabled={search.busy}>
              {search.busy ? '찾는 중…' : '검색'}
            </button>
          </form>
          <FormMessage error={search.error} />
          {results && results.length === 0 && <p className="hint">찾는 학교가 없어요. 학교 이름을 다시 확인해 주세요.</p>}
          {results && results.length > 0 && (
            <ul className="manage-list" aria-label="학교 검색 결과">
              {results.map((s) => (
                <li key={`${s.neis_office_code}-${s.neis_school_code}`} className="manage-item">
                  <div className="manage-item-body">
                    <strong>{s.school_name}</strong>
                    <span className="manage-item-meta">{[s.school_kind, s.office_name, s.address].filter(Boolean).join(' · ')}</span>
                  </div>
                  <div className="manage-item-actions">
                    <button type="button" className="button button-secondary" disabled={save.busy} onClick={() => void connect(s)} aria-label={`${s.school_name} 연결`}>
                      연결
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

// ------------------------------------------------------------ 시간표 (C-2)
function TimetableSection({ kid }: { kid: FullMember }) {
  const path = `/timetable?member_id=${encodeURIComponent(kid.id)}`
  const entries = useLoad(path, () => api<{ entries: TimetableEntry[] }>(path).then((r) => r.entries))
  const [form, setForm] = useState({ weekday: 1, period: 1, subject: '' })
  const [editingId, setEditingId] = useState<string | null>(null)
  const save = useSubmit({ subject: '과목', period: '교시', weekday: '요일' })
  const remove = useSubmit()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const id = editingId
    const ok = await save.submit(async () => {
      if (id) await api(`/timetable/${encodeURIComponent(id)}`, { method: 'PATCH', body: form })
      else await api('/timetable', { method: 'POST', body: { member_id: kid.id, ...form } })
    }, id ? '시간표를 고쳤어요.' : `${weekdayLabel(form.weekday)}요일 ${form.period}교시를 넣었어요.`)
    if (ok) {
      setEditingId(null)
      // 다음 교시를 바로 넣기 쉽게 교시를 하나 올려요.
      setForm((f) => ({ ...f, period: Math.min(f.period + 1, 10), subject: '' }))
      entries.reload()
    }
  }

  async function handleDelete(entry: TimetableEntry) {
    const ok = await remove.submit(() => api(`/timetable/${encodeURIComponent(entry.id)}`, { method: 'DELETE' }))
    if (ok) entries.reload()
  }

  return (
    <section className="card manage-section" aria-labelledby={`tt-${kid.id}`}>
      <h2 id={`tt-${kid.id}`}>시간표</h2>
      <form className="inline-form" onSubmit={handleSubmit} noValidate aria-label={editingId ? '시간표 고치기' : '시간표 추가'}>
        <label className="field">
          <span className="field-label">요일</span>
          <WeekdaySelect id={`tt-wd-${kid.id}`} value={form.weekday} onChange={(weekday) => setForm((f) => ({ ...f, weekday }))} />
        </label>
        <label className="field narrow">
          <span className="field-label">교시</span>
          <select value={form.period} onChange={(e) => setForm((f) => ({ ...f, period: Number(e.target.value) }))}>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((p) => (
              <option key={p} value={p}>
                {p}교시
              </option>
            ))}
          </select>
        </label>
        <label className="field grow">
          <span className="field-label">과목</span>
          <input value={form.subject} maxLength={30} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} />
        </label>
        <button type="submit" className="button button-primary" disabled={save.busy}>
          {editingId ? '저장' : '넣기'}
        </button>
        {editingId && (
          <button type="button" className="button" onClick={() => (setEditingId(null), setForm((f) => ({ ...f, subject: '' })), save.clear())}>
            취소
          </button>
        )}
      </form>
      <FormMessage error={save.error ?? remove.error} done={save.done} />
      <LoadGate state={entries.state} onRetry={() => entries.reload()}>
        {(list) => {
          if (list.length === 0) return <p className="hint">시간표가 비어 있어요.</p>
          const days = WEEKDAYS.filter((d) => list.some((e) => e.weekday === d))
          return (
            <div className="timetable-days">
              {days.map((day) => (
                <div key={day} className="timetable-day">
                  <h3>{weekdayLabel(day)}요일</h3>
                  <ul className="manage-list compact">
                    {list
                      .filter((e) => e.weekday === day)
                      .sort((a, b) => a.period - b.period)
                      .map((entry) => (
                        <li key={entry.id} className={entry.id === editingId ? 'manage-item editing' : 'manage-item'}>
                          <span className="manage-item-body">
                            {entry.period}교시 <strong>{entry.subject}</strong>
                          </span>
                          <span className="manage-item-actions">
                            <button
                              type="button"
                              className="button button-secondary"
                              onClick={() => (setEditingId(entry.id), setForm({ weekday: entry.weekday, period: entry.period, subject: entry.subject }), save.clear())}
                              aria-label={`${weekdayLabel(day)}요일 ${entry.period}교시 고치기`}
                            >
                              고치기
                            </button>
                            <button
                              type="button"
                              className="button button-secondary button-danger"
                              disabled={remove.busy}
                              onClick={() => void handleDelete(entry)}
                              aria-label={`${weekdayLabel(day)}요일 ${entry.period}교시 지우기`}
                            >
                              지우기
                            </button>
                          </span>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
          )
        }}
      </LoadGate>
    </section>
  )
}

// ------------------------------------------------------------ 준비물 (C-2): 매주 요일 반복 또는 특정 날짜
function SuppliesSection({ kid }: { kid: FullMember }) {
  const { timeZone } = useHouseholdInfo()
  const today = todayIn(timeZone)
  const path = `/supplies?member_id=${encodeURIComponent(kid.id)}`
  const supplies = useLoad(path, () => api<{ supplies: Supply[] }>(path).then((r) => r.supplies))
  const empty = { mode: 'weekday' as 'weekday' | 'date', weekday: 1, date: today, item: '' }
  const [form, setForm] = useState(empty)
  const [editingId, setEditingId] = useState<string | null>(null)
  const save = useSubmit({ item: '준비물', date: '날짜', weekday: '요일' })
  const remove = useSubmit()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const when = form.mode === 'weekday' ? { weekday: form.weekday, date: null } : { weekday: null, date: form.date }
    const id = editingId
    const ok = await save.submit(async () => {
      if (id) await api(`/supplies/${encodeURIComponent(id)}`, { method: 'PATCH', body: { ...when, item: form.item } })
      else await api('/supplies', { method: 'POST', body: { member_id: kid.id, ...when, item: form.item } })
    }, id ? '준비물을 고쳤어요.' : '준비물을 넣었어요.')
    if (ok) {
      setEditingId(null)
      setForm((f) => ({ ...f, item: '' }))
      supplies.reload()
    }
  }

  async function handleDelete(supply: Supply) {
    const ok = await remove.submit(() => api(`/supplies/${encodeURIComponent(supply.id)}`, { method: 'DELETE' }))
    if (ok) supplies.reload()
  }

  return (
    <section className="card manage-section" aria-labelledby={`sp-${kid.id}`}>
      <h2 id={`sp-${kid.id}`}>준비물</h2>
      <form className="manage-form" onSubmit={handleSubmit} noValidate aria-label={editingId ? '준비물 고치기' : '준비물 추가'}>
        <fieldset className="radio-row">
          <legend className="field-label">언제</legend>
          <label>
            <input type="radio" name={`sp-mode-${kid.id}`} checked={form.mode === 'weekday'} onChange={() => setForm((f) => ({ ...f, mode: 'weekday' }))} />
            매주 같은 요일
          </label>
          <label>
            <input type="radio" name={`sp-mode-${kid.id}`} checked={form.mode === 'date'} onChange={() => setForm((f) => ({ ...f, mode: 'date' }))} />
            특정 날짜
          </label>
        </fieldset>
        <div className="inline-form">
          {form.mode === 'weekday' ? (
            <label className="field">
              <span className="field-label">요일</span>
              <WeekdaySelect id={`sp-wd-${kid.id}`} value={form.weekday} onChange={(weekday) => setForm((f) => ({ ...f, weekday }))} />
            </label>
          ) : (
            <label className="field">
              <span className="field-label">날짜</span>
              <input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
            </label>
          )}
          <label className="field grow">
            <span className="field-label">준비물</span>
            <input value={form.item} maxLength={100} onChange={(e) => setForm((f) => ({ ...f, item: e.target.value }))} />
          </label>
          <button type="submit" className="button button-primary" disabled={save.busy}>
            {editingId ? '저장' : '넣기'}
          </button>
          {editingId && (
            <button type="button" className="button" onClick={() => (setEditingId(null), setForm((f) => ({ ...f, item: '' })), save.clear())}>
              취소
            </button>
          )}
        </div>
      </form>
      <FormMessage error={save.error ?? remove.error} done={save.done} />
      <LoadGate state={supplies.state} onRetry={() => supplies.reload()}>
        {(list) => {
          // 지난 날짜 준비물은 숨겨요(지울 필요 없이 대시보드에도 안 나와요).
          const shown = list
            .filter((s) => s.date === null || s.date >= today)
            .sort((a, b) => (a.weekday ?? 8) - (b.weekday ?? 8) || (a.date ?? '').localeCompare(b.date ?? '') || a.item.localeCompare(b.item))
          if (shown.length === 0) return <p className="hint">등록한 준비물이 없어요.</p>
          return (
            <ul className="manage-list compact">
              {shown.map((s) => {
                const when = s.weekday !== null ? `매주 ${weekdayLabel(s.weekday)}요일` : dateLabel(s.date ?? '')
                return (
                  <li key={s.id} className={s.id === editingId ? 'manage-item editing' : 'manage-item'}>
                    <span className="manage-item-body">
                      <span className="manage-item-meta">{when}</span> <strong>{s.item}</strong>
                    </span>
                    <span className="manage-item-actions">
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => {
                          setEditingId(s.id)
                          setForm({ mode: s.weekday !== null ? 'weekday' : 'date', weekday: s.weekday ?? 1, date: s.date ?? today, item: s.item })
                          save.clear()
                        }}
                        aria-label={`${s.item} 고치기`}
                      >
                        고치기
                      </button>
                      <button
                        type="button"
                        className="button button-secondary button-danger"
                        disabled={remove.busy}
                        onClick={() => void handleDelete(s)}
                        aria-label={`${s.item} 지우기`}
                      >
                        지우기
                      </button>
                    </span>
                  </li>
                )
              })}
            </ul>
          )
        }}
      </LoadGate>
    </section>
  )
}

// ------------------------------------------------------------ 학원 (C-3): 매주 요일·시간 반복
function AcademiesSection({ kid }: { kid: FullMember }) {
  const path = `/academies?member_id=${encodeURIComponent(kid.id)}`
  const academies = useLoad(path, () => api<{ academies: Academy[] }>(path).then((r) => r.academies))
  const empty = { name: '', weekday: 1, start_time: '15:00', end_time: '16:00' }
  const [form, setForm] = useState(empty)
  const [editingId, setEditingId] = useState<string | null>(null)
  const save = useSubmit({ name: '학원 이름', start_time: '시작 시간', end_time: '끝 시간', weekday: '요일' })
  const remove = useSubmit()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const id = editingId
    const ok = await save.submit(async () => {
      if (id) await api(`/academies/${encodeURIComponent(id)}`, { method: 'PATCH', body: form })
      else await api('/academies', { method: 'POST', body: { member_id: kid.id, ...form } })
    }, id ? '학원 일정을 고쳤어요.' : '학원 일정을 넣었어요.')
    if (ok) {
      setEditingId(null)
      setForm((f) => ({ ...f, weekday: Math.min(f.weekday + 1, 7) }))
      academies.reload()
    }
  }

  async function handleDelete(a: Academy) {
    const ok = await remove.submit(() => api(`/academies/${encodeURIComponent(a.id)}`, { method: 'DELETE' }))
    if (ok) academies.reload()
  }

  return (
    <section className="card manage-section" aria-labelledby={`ac-${kid.id}`}>
      <h2 id={`ac-${kid.id}`}>학원</h2>
      <form className="manage-form" onSubmit={handleSubmit} noValidate aria-label={editingId ? '학원 고치기' : '학원 추가'}>
        <label className="field">
          <span className="field-label">학원 이름</span>
          <input value={form.name} maxLength={50} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
        </label>
        <div className="inline-form">
          <label className="field">
            <span className="field-label">요일</span>
            <WeekdaySelect id={`ac-wd-${kid.id}`} value={form.weekday} onChange={(weekday) => setForm((f) => ({ ...f, weekday }))} />
          </label>
          <label className="field">
            <span className="field-label">시작</span>
            <input type="time" value={form.start_time} onChange={(e) => setForm((f) => ({ ...f, start_time: e.target.value }))} />
          </label>
          <label className="field">
            <span className="field-label">끝</span>
            <input type="time" value={form.end_time} onChange={(e) => setForm((f) => ({ ...f, end_time: e.target.value }))} />
          </label>
        </div>
        <p className="hint">요일마다 하나씩 넣어요. 넣고 나면 다음 요일이 골라져요.</p>
        <div className="button-row">
          <button type="submit" className="button button-primary" disabled={save.busy}>
            {editingId ? '저장' : '넣기'}
          </button>
          {editingId && (
            <button type="button" className="button" onClick={() => (setEditingId(null), setForm(empty), save.clear())}>
              취소
            </button>
          )}
        </div>
      </form>
      <FormMessage error={save.error ?? remove.error} done={save.done} />
      <LoadGate state={academies.state} onRetry={() => academies.reload()}>
        {(list) => {
          if (list.length === 0) return <p className="hint">등록한 학원이 없어요.</p>
          const sorted = [...list].sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time))
          return (
            <ul className="manage-list compact">
              {sorted.map((a) => (
                <li key={a.id} className={a.id === editingId ? 'manage-item editing' : 'manage-item'}>
                  <span className="manage-item-body">
                    <span className="manage-item-meta">
                      {weekdayLabel(a.weekday)} {shortTime(a.start_time)}~{shortTime(a.end_time)}
                    </span>{' '}
                    <strong>{a.name}</strong>
                  </span>
                  <span className="manage-item-actions">
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() => {
                        setEditingId(a.id)
                        setForm({ name: a.name, weekday: a.weekday, start_time: shortTime(a.start_time), end_time: shortTime(a.end_time) })
                        save.clear()
                      }}
                      aria-label={`${weekdayLabel(a.weekday)}요일 ${a.name} 고치기`}
                    >
                      고치기
                    </button>
                    <button
                      type="button"
                      className="button button-secondary button-danger"
                      disabled={remove.busy}
                      onClick={() => void handleDelete(a)}
                      aria-label={`${weekdayLabel(a.weekday)}요일 ${a.name} 지우기`}
                    >
                      지우기
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )
        }}
      </LoadGate>
    </section>
  )
}
