import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api.ts'
import { zonedParts } from '../../lib/dashboard.ts'
import type { CalendarFeed, FullMember } from '../../lib/manage.ts'
import { FormMessage, LoadGate, MemberBadge } from './common.tsx'
import { useHouseholdInfo, useLoad, useMembers, useSubmit } from './hooks.ts'

// /manage/calendars: 구성원별 구글 캘린더 연결 (PRD C-9, TS §7)
// - 구글 캘린더의 "iCal 형식의 비공개 주소"를 등록하면 백엔드가 읽어서 대시보드 ②칸에 함께 보여 줘요 (읽기 전용, 최대 15분 지연).
// - 서버는 https://calendar.google.com/calendar/ical/... 주소만 받아요(SSRF 방지). 등록한 주소는 다시 보여 주지 않고 가려서 보여 줘요.
// - 등록·삭제는 가족 구성원 누구나 할 수 있어요 (서버·DB 규칙과 같음).

const LABELS = { member_id: '누구 캘린더', label: '캘린더 이름', ical_url: 'iCal 주소' }
type Form = { member_id: string; label: string; ical_url: string }

export default function CalendarsPage() {
  const members = useMembers()
  const feeds = useLoad('calendar-feeds', () => api<{ feeds: CalendarFeed[] }>('/calendar-feeds').then((r) => r.feeds))

  return (
    <main className="manage-main" aria-labelledby="calendars-title">
      <h1 id="calendars-title">구글 캘린더 연결</h1>
      <p className="hint">
        구글 캘린더 일정을 대시보드에 함께 보여 줘요. 이 앱에서 구글 일정을 고치지는 않아요(읽기 전용). 구글에서 바꾼 내용은 최대 15분 뒤에
        나와요.
      </p>
      <HowTo />
      <LoadGate state={members.state} onRetry={members.reload}>
        {(list) => <FeedsEditor members={list} feeds={feeds} />}
      </LoadGate>
    </main>
  )
}

function HowTo() {
  return (
    <details className="card howto">
      <summary>
        <strong>iCal 주소 찾는 방법</strong> (PC에서)
      </summary>
      <ol>
        <li>PC 브라우저에서 구글 캘린더(calendar.google.com)를 열어요. 휴대폰 앱에는 이 메뉴가 없어요.</li>
        <li>왼쪽 "내 캘린더"에서 연결할 캘린더 이름 옆 ⋮ 버튼 → "설정 및 공유"를 눌러요.</li>
        <li>
          아래로 내려 "캘린더 통합"의 <strong>"iCal 형식의 비공개 주소"</strong>를 복사해요.
          <br />
          <span className="hint">https://calendar.google.com/calendar/ical/…/private-…/basic.ics 모양이에요.</span>
        </li>
        <li>여기에 붙여 넣고 "연결"을 눌러요.</li>
      </ol>
      <p className="hint">
        바로 위의 "iCal 형식의 공개 주소"(…/public/basic.ics)는 캘린더를 공개한 경우에만 쓸 수 있어요. 회사·학교 계정은 관리자가 막아서 비공개 주소가 안
        보일 수 있어요.
      </p>
      <p className="hint">
        ⚠ 비공개 주소를 아는 사람은 그 캘린더를 모두 볼 수 있어요. 다른 곳에 공유하지 마세요. 주소가 새어 나간 것 같으면 같은 화면의 "재설정"으로
        새 주소를 만들고, 여기서 예전 연결을 지운 뒤 새 주소로 다시 연결하세요.
      </p>
    </details>
  )
}

function FeedsEditor({ members, feeds }: { members: FullMember[]; feeds: ReturnType<typeof useLoad<CalendarFeed[]>> }) {
  const { timeZone } = useHouseholdInfo()
  const empty = (): Form => ({ member_id: members[0]?.id ?? '', label: '', ical_url: '' })
  const [form, setForm] = useState<Form>(empty)
  const save = useSubmit(LABELS)
  const action = useSubmit()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!form.label.trim()) return save.setError('캘린더 이름을 적어 주세요.')
    if (!form.ical_url.trim()) return save.setError('iCal 주소를 붙여 넣어 주세요.')
    const ok = await save.submit(
      () => api('/calendar-feeds', { method: 'POST', body: { ...form, ical_url: form.ical_url.trim() } }),
      '캘린더를 연결했어요. 대시보드에 일정이 나오기까지 조금 걸릴 수 있어요.',
    )
    if (ok) {
      setForm((f) => ({ ...empty(), member_id: f.member_id }))
      feeds.reload()
    }
  }

  async function handleDelete(feed: CalendarFeed) {
    if (!window.confirm(`"${feed.label}" 캘린더 연결을 지울까요? 구글 캘린더의 일정은 그대로 남아요.`)) return
    const ok = await action.submit(() => api(`/calendar-feeds/${encodeURIComponent(feed.id)}`, { method: 'DELETE' }), '캘린더 연결을 지웠어요.')
    if (ok) feeds.reload()
  }

  const when = (iso: string) => {
    const p = zonedParts(new Date(iso), timeZone)
    const [, m, d] = p.date.split('-').map(Number)
    return `${m}월 ${d}일 ${p.time}`
  }

  return (
    <>
      <form className="card manage-form" onSubmit={handleSubmit} noValidate aria-label="캘린더 연결">
        <h2>새 캘린더 연결</h2>
        <div className="field-row">
          <label className="field">
            <span className="field-label">누구 캘린더</span>
            <select value={form.member_id} onChange={(e) => setForm((f) => ({ ...f, member_id: e.target.value }))}>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.display_name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">캘린더 이름</span>
            <input value={form.label} maxLength={50} placeholder="예: 엄마 회사" onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
          </label>
        </div>
        <label className="field">
          <span className="field-label">iCal 주소 (비공개 주소)</span>
          <input
            type="url"
            value={form.ical_url}
            maxLength={2000}
            autoComplete="off"
            spellCheck={false}
            placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
            onChange={(e) => setForm((f) => ({ ...f, ical_url: e.target.value }))}
          />
        </label>
        {/\/public\/basic\.ics\s*$/.test(form.ical_url) && (
          <p className="form-error" role="note">
            ⚠ 이 주소는 "공개 주소"예요. 캘린더를 공개하지 않았다면 불러올 수 없어요. 같은 화면 아래쪽의 "iCal 형식의 비공개 주소"(…/private-…/basic.ics)를 넣어
            주세요.
          </p>
        )}
        <FormMessage error={save.error} done={save.done} />
        <div className="button-row">
          <button type="submit" className="button button-primary" disabled={save.busy}>
            {save.busy ? '연결 중…' : '연결'}
          </button>
        </div>
      </form>

      <section className="manage-list-section" aria-labelledby="feeds-list-title">
        <h2 id="feeds-list-title">연결된 캘린더</h2>
        <FormMessage error={action.error} done={action.done} />
        <LoadGate state={feeds.state} onRetry={feeds.reload}>
          {(list) =>
            list.length === 0 ? (
              <p className="hint">연결된 캘린더가 없어요.</p>
            ) : (
              <ul className="manage-list">
                {list.map((feed) => {
                  const owner = members.find((m) => m.id === feed.member_id) ?? null
                  return (
                    <li key={feed.id} className="manage-item">
                      <div className="manage-item-body">
                        <strong>{feed.label}</strong>
                        <span className="manage-item-meta">
                          {owner ? <MemberBadge member={owner} /> : '구성원'} · <span className="masked-url">{feed.ical_url_masked}</span>
                        </span>
                        {feed.last_error ? (
                          <span className="form-error feed-error">불러오지 못했어요: {feed.last_error}</span>
                        ) : feed.last_fetched_at ? (
                          <span className="manage-item-meta">마지막으로 불러온 때: {when(feed.last_fetched_at)}</span>
                        ) : (
                          <span className="manage-item-meta">아직 불러오지 않았어요. 대시보드를 열면 불러와요.</span>
                        )}
                      </div>
                      <div className="manage-item-actions">
                        <button
                          type="button"
                          className="button button-secondary button-danger"
                          disabled={action.busy}
                          onClick={() => void handleDelete(feed)}
                          aria-label={`${feed.label} 연결 지우기`}
                        >
                          연결 지우기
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
    </>
  )
}
