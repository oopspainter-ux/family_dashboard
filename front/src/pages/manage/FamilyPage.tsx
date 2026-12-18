import { useState, type FormEvent } from 'react'
import { useAuth } from '../../auth/authContext.ts'
import { api, describeError } from '../../lib/api.ts'
import { shortTime } from '../../lib/dashboard.ts'
import { ROLE_LABELS, weekdaysLabel, type FullMember, type GeoResult, type HouseholdSettings } from '../../lib/manage.ts'
import { FormMessage, LoadGate, MemberBadge, WeekdayChecks } from './common.tsx'
import { useHouseholdInfo, useLoad, useMembers, useSubmit } from './hooks.ts'

// /manage/family: 가족 설정 (PRD A-5, A-6, C-8, B-8)
// - 가족 이름·지역·분리수거 요일·슬라이드쇼·초대 코드·아이 추가·구성원 삭제는 관리자만 바꿀 수 있어요
//   (서버 requireAdmin + DB RLS). 보호자에게는 현재 값만 보여 줘요.
// - 구성원 이름·색은 관리자는 누구나, 보호자는 본인만 바꿀 수 있어요.
// - 구성원 역할(아이 여부)은 바꿀 수 없어요: 아이는 여기서 프로필로 추가하고, 보호자는 초대 코드로 합류해요.

const LABELS = {
  name: '가족 이름',
  region_name: '지역',
  timezone: '시간대',
  recycling_weekdays: '분리수거 요일',
  slideshow_idle_minutes: '슬라이드쇼 대기 시간',
  slideshow_night_start: '야간 시작 시각',
  slideshow_night_end: '야간 끝 시각',
  display_name: '이름',
  color: '색',
}

const PALETTE = ['#E8590C', '#1971C2', '#2F9E44', '#AE3EC9', '#F08C00', '#C2255C', '#0C8599', '#5C940D']

export default function FamilyPage() {
  const { isAdmin } = useHouseholdInfo()
  const household = useLoad('household', () => api<{ household: HouseholdSettings }>('/household').then((r) => r.household))
  const members = useMembers()

  return (
    <main className="manage-main" aria-labelledby="family-title">
      <h1 id="family-title">가족 설정</h1>
      {!isAdmin && <p className="hint">가족 설정은 가족 관리자만 바꿀 수 있어요. 내 이름과 색은 직접 바꿀 수 있어요.</p>}
      <LoadGate state={household.state} onRetry={household.reload}>
        {(h) => (
          <>
            <NameSection household={h} isAdmin={isAdmin} onSaved={household.reload} />
            <RegionSection household={h} isAdmin={isAdmin} onSaved={household.reload} />
            <RecyclingSection household={h} isAdmin={isAdmin} onSaved={household.reload} />
            <SlideshowSection household={h} isAdmin={isAdmin} onSaved={household.reload} />
          </>
        )}
      </LoadGate>
      <LoadGate state={members.state} onRetry={members.reload}>
        {(list) => <MembersSection members={list} isAdmin={isAdmin} onSaved={members.reload} />}
      </LoadGate>
      {isAdmin && <InviteSection />}
    </main>
  )
}

type SectionProps = { household: HouseholdSettings; isAdmin: boolean; onSaved: () => void }

/** 가족 이름·시간대가 바뀌면 위쪽 띠와 다른 화면도 새 값을 쓰도록 /me를 조용히 다시 불러요. */
function usePatchHousehold() {
  const { reloadMe } = useAuth()
  const save = useSubmit(LABELS)
  async function patch(body: Partial<HouseholdSettings>, done: string, refreshMe = false) {
    const ok = await save.submit(() => api('/household', { method: 'PATCH', body }), done)
    if (ok && refreshMe) await reloadMe({ quiet: true })
    return ok
  }
  return { save, patch }
}

function NameSection({ household, isAdmin, onSaved }: SectionProps) {
  const [name, setName] = useState(household.name)
  const { save, patch } = usePatchHousehold()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return save.setError('가족 이름을 적어 주세요.')
    if (await patch({ name }, '가족 이름을 바꿨어요.', true)) onSaved()
  }

  return (
    <section className="card manage-section" aria-labelledby="family-name-title">
      <h2 id="family-name-title">가족 이름</h2>
      {isAdmin ? (
        <form className="inline-form" onSubmit={handleSubmit} noValidate aria-label="가족 이름 바꾸기">
          <label className="field grow">
            <span className="field-label">가족 이름</span>
            <input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="submit" className="button button-primary" disabled={save.busy || name.trim() === household.name}>
            저장
          </button>
        </form>
      ) : (
        <p className="setting-value">{household.name}</p>
      )}
      <FormMessage error={save.error} done={save.done} />
    </section>
  )
}

function RegionSection({ household, isAdmin, onSaved }: SectionProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GeoResult[] | null>(null)
  const search = useSubmit({ q: '지역 이름' })
  const { save, patch } = usePatchHousehold()

  async function handleSearch(e: FormEvent) {
    e.preventDefault()
    if (query.trim().length < 2) return search.setError('지역 이름을 2자 이상 적어 주세요.')
    save.clear()
    setResults(null)
    await search.submit(async () => {
      const r = await api<{ results: GeoResult[] }>(`/geocode?q=${encodeURIComponent(query.trim())}`)
      setResults(r.results)
    })
  }

  async function choose(result: GeoResult) {
    const body: Partial<HouseholdSettings> = {
      region_name: result.label.slice(0, 100),
      latitude: result.latitude,
      longitude: result.longitude,
    }
    const tzChanged = !!result.timezone && result.timezone !== household.timezone
    if (tzChanged) body.timezone = result.timezone as string
    if (await patch(body, `지역을 "${result.label}"(으)로 바꿨어요. 대시보드 날씨도 이 지역으로 나와요.`, tzChanged)) {
      setResults(null)
      setQuery('')
      onSaved()
    }
  }

  return (
    <section className="card manage-section" aria-labelledby="family-region-title">
      <h2 id="family-region-title">지역 (날씨용)</h2>
      <p className="setting-value">
        {household.region_name ?? '아직 정하지 않았어요. 지역을 정해야 대시보드에 날씨가 나와요.'}
        {household.region_name && <span className="hint"> · 시간대 {household.timezone}</span>}
      </p>
      {isAdmin && (
        <>
          <form className="inline-form" onSubmit={handleSearch} noValidate aria-label="지역 검색">
            <label className="field grow">
              <span className="field-label">지역 검색</span>
              <input value={query} maxLength={50} placeholder="예: 수원, 강남구" onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button type="submit" className="button button-secondary" disabled={search.busy}>
              {search.busy ? '찾는 중…' : '찾기'}
            </button>
          </form>
          <FormMessage error={search.error} />
          {results && results.length === 0 && <p className="hint">찾는 지역이 없어요. 시·구 이름으로 다시 찾아 주세요.</p>}
          {results && results.length > 0 && (
            <ul className="manage-list compact" aria-label="지역 검색 결과">
              {results.map((r) => (
                <li key={`${r.latitude},${r.longitude},${r.label}`} className="manage-item">
                  <span className="manage-item-body">{r.label}</span>
                  <div className="manage-item-actions">
                    <button type="button" className="button button-secondary" disabled={save.busy} onClick={() => void choose(r)} aria-label={`${r.label} 고르기`}>
                      고르기
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <FormMessage error={save.error} done={save.done} />
    </section>
  )
}

function RecyclingSection({ household, isAdmin, onSaved }: SectionProps) {
  const [days, setDays] = useState(household.recycling_weekdays)
  const { save, patch } = usePatchHousehold()
  const changed = days.join(',') !== [...household.recycling_weekdays].sort().join(',')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (await patch({ recycling_weekdays: days }, '분리수거 요일을 저장했어요.')) onSaved()
  }

  return (
    <section className="card manage-section" aria-labelledby="family-recycling-title">
      <h2 id="family-recycling-title">분리수거 요일</h2>
      {isAdmin ? (
        <form className="manage-form" onSubmit={handleSubmit} noValidate aria-label="분리수거 요일">
          <WeekdayChecks legend="분리수거 하는 날 (대시보드에 그날 강조)" value={days} onChange={setDays} />
          <div className="button-row">
            <button type="submit" className="button button-primary" disabled={save.busy || !changed}>
              저장
            </button>
          </div>
        </form>
      ) : (
        <p className="setting-value">{household.recycling_weekdays.length ? weekdaysLabel(household.recycling_weekdays) : '정하지 않았어요.'}</p>
      )}
      <FormMessage error={save.error} done={save.done} />
    </section>
  )
}

function SlideshowSection({ household, isAdmin, onSaved }: SectionProps) {
  const [idle, setIdle] = useState<number>(household.slideshow_idle_minutes)
  const [night, setNight] = useState(household.slideshow_night_start !== null && household.slideshow_night_end !== null)
  const [start, setStart] = useState(shortTime(household.slideshow_night_start) || '22:00')
  const [end, setEnd] = useState(shortTime(household.slideshow_night_end) || '07:00')
  const { save, patch } = usePatchHousehold()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!Number.isInteger(idle) || idle < 1 || idle > 120) return save.setError('대기 시간은 1분부터 120분까지의 정수로 적어 주세요.')
    if (night && (!start || !end)) return save.setError('야간 시작·끝 시각을 정해 주세요.')
    if (night && start === end) return save.setError('야간 시작과 끝 시각이 같을 수 없어요.')
    const body = {
      slideshow_idle_minutes: idle,
      slideshow_night_start: night ? start : null,
      slideshow_night_end: night ? end : null,
    }
    if (await patch(body, '슬라이드쇼 설정을 저장했어요.')) onSaved()
  }

  const nightLabel =
    household.slideshow_night_start && household.slideshow_night_end
      ? `${shortTime(household.slideshow_night_start)} ~ ${shortTime(household.slideshow_night_end)}에는 바로 사진으로 바뀌어요.`
      : '야간 자동 전환은 쓰지 않아요.'

  return (
    <section className="card manage-section" aria-labelledby="family-slideshow-title">
      <h2 id="family-slideshow-title">사진 슬라이드쇼</h2>
      <p className="hint">대시보드를 정해진 시간 동안 만지지 않거나 야간 시간대가 되면 가족사진으로 바뀌어요. 화면을 만지면 돌아와요. (사진이 있을 때만)</p>
      {isAdmin ? (
        <form className="manage-form" onSubmit={handleSubmit} noValidate aria-label="슬라이드쇼 설정">
          <label className="field narrow">
            <span className="field-label">대기 시간 (분, 1~120)</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={120}
              value={Number.isNaN(idle) ? '' : idle}
              onChange={(e) => setIdle(e.target.value === '' ? Number.NaN : Number(e.target.value))}
            />
          </label>
          <label className="check-row">
            <input type="checkbox" checked={night} onChange={(e) => setNight(e.target.checked)} />
            야간에는 바로 사진으로 바꾸기
          </label>
          {night && (
            <div className="field-row">
              <label className="field">
                <span className="field-label">야간 시작</span>
                <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">야간 끝</span>
                <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
              </label>
            </div>
          )}
          <div className="button-row">
            <button type="submit" className="button button-primary" disabled={save.busy}>
              저장
            </button>
          </div>
        </form>
      ) : (
        <p className="setting-value">
          {household.slideshow_idle_minutes}분 동안 만지지 않으면 사진으로 바뀌어요. {nightLabel}
        </p>
      )}
      <FormMessage error={save.error} done={save.done} />
    </section>
  )
}

function MembersSection({ members, isAdmin, onSaved }: { members: FullMember[]; isAdmin: boolean; onSaved: () => void }) {
  const { meState, reloadMe } = useAuth()
  const myId = meState.status === 'ready' ? meState.me.member?.id : undefined
  const action = useSubmit(LABELS)
  const [childName, setChildName] = useState('')
  const [childColor, setChildColor] = useState(PALETTE[2])
  const add = useSubmit(LABELS)

  async function saveMember(member: FullMember, body: { display_name: string; color: string }) {
    if (!body.display_name.trim()) return action.setError('이름을 적어 주세요.')
    const ok = await action.submit(
      () => api(`/members/${encodeURIComponent(member.id)}`, { method: 'PATCH', body }),
      `${body.display_name.trim()} 정보를 저장했어요.`,
    )
    if (ok) {
      if (member.id === myId) await reloadMe({ quiet: true })
      onSaved()
    }
  }

  async function removeMember(member: FullMember) {
    const what =
      member.role === 'child'
        ? `아이 프로필 "${member.display_name}"을(를) 지울까요? 이 아이의 시간표·준비물·학원·할 일·포인트 기록과 캘린더 연결이 모두 지워지고, 이 아이의 일정은 "가족 전체" 일정으로 남아요.`
        : `"${member.display_name}"을(를) 가족에서 내보낼까요? 이 사람의 계정은 남지만 우리 가족 정보는 더 볼 수 없어요. 이 사람의 구글 캘린더 연결은 지워지고, 일정은 "가족 전체" 일정으로 남아요.`
    if (!window.confirm(what)) return
    const ok = await action.submit(() => api(`/members/${encodeURIComponent(member.id)}`, { method: 'DELETE' }), `${member.display_name}을(를) 지웠어요.`)
    if (ok) onSaved()
  }

  async function addChild(e: FormEvent) {
    e.preventDefault()
    if (!childName.trim()) return add.setError('아이 이름을 적어 주세요.')
    const ok = await add.submit(
      () => api('/members', { method: 'POST', body: { display_name: childName, color: childColor } }),
      `아이 프로필 "${childName.trim()}"을(를) 추가했어요. "아이" 화면에서 학교·시간표를 넣을 수 있어요.`,
    )
    if (ok) {
      setChildName('')
      onSaved()
    }
  }

  return (
    <section className="card manage-section" aria-labelledby="family-members-title">
      <h2 id="family-members-title">구성원</h2>
      <p className="hint">색은 대시보드 일정·아이 칸에서 사람을 구분할 때 써요.</p>
      <FormMessage error={action.error} done={action.done} />
      <ul className="manage-list">
        {members.map((m) => (
          <MemberRow
            key={`${m.id}:${m.display_name}:${m.color}`}
            member={m}
            isMe={m.id === myId}
            canEdit={isAdmin || m.id === myId}
            canRemove={isAdmin && m.id !== myId}
            busy={action.busy}
            onSave={(body) => void saveMember(m, body)}
            onRemove={() => void removeMember(m)}
          />
        ))}
      </ul>
      {isAdmin && (
        <form className="manage-form add-child-form" onSubmit={addChild} noValidate aria-label="아이 프로필 추가">
          <h3>아이 프로필 추가</h3>
          <p className="hint">아이는 계정 없이 프로필만 만들어요. 배우자 같은 보호자는 아래 초대 코드로 합류해요.</p>
          <div className="inline-form">
            <label className="field grow">
              <span className="field-label">아이 이름</span>
              <input value={childName} maxLength={30} placeholder="예: 첫째" onChange={(e) => setChildName(e.target.value)} />
            </label>
            <label className="field color-field">
              <span className="field-label">색</span>
              <input type="color" value={childColor} onChange={(e) => setChildColor(e.target.value)} />
            </label>
            <button type="submit" className="button button-primary" disabled={add.busy}>
              아이 추가
            </button>
          </div>
          <FormMessage error={add.error} done={add.done} />
        </form>
      )}
    </section>
  )
}

function MemberRow({
  member,
  isMe,
  canEdit,
  canRemove,
  busy,
  onSave,
  onRemove,
}: {
  member: FullMember
  isMe: boolean
  canEdit: boolean
  canRemove: boolean
  busy: boolean
  onSave: (body: { display_name: string; color: string }) => void
  onRemove: () => void
}) {
  const [name, setName] = useState(member.display_name)
  const [color, setColor] = useState(member.color.toLowerCase())
  const changed = name.trim() !== member.display_name || color !== member.color.toLowerCase()

  return (
    <li className="manage-item member-row">
      <div className="manage-item-body">
        <span>
          <MemberBadge member={{ display_name: member.display_name, color: member.color }} />
          <span className="role-tag">{ROLE_LABELS[member.role]}</span>
          {isMe && <span className="role-tag">나</span>}
        </span>
        {member.role === 'child' && member.school_name && <span className="manage-item-meta">{member.school_name}</span>}
      </div>
      {canEdit && (
        <form
          className="inline-form member-edit"
          onSubmit={(e) => {
            e.preventDefault()
            onSave({ display_name: name, color })
          }}
          noValidate
          aria-label={`${member.display_name} 정보 바꾸기`}
        >
          <label className="field grow">
            <span className="field-label">이름</span>
            <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field color-field">
            <span className="field-label">색</span>
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label={`${member.display_name} 색`} />
          </label>
          <button type="submit" className="button button-secondary" disabled={busy || !changed}>
            저장
          </button>
          {canRemove && (
            <button type="button" className="button button-secondary button-danger" disabled={busy} onClick={onRemove}>
              {member.role === 'child' ? '지우기' : '내보내기'}
            </button>
          )}
        </form>
      )}
    </li>
  )
}

function InviteSection() {
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function issue() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ code: string }>('/invites', { method: 'POST', body: {} })
      setCode(r.code)
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card manage-section" aria-labelledby="family-invite-title">
      <h2 id="family-invite-title">초대 코드</h2>
      <p className="hint">배우자 같은 보호자를 가족에 초대할 때 써요. 코드는 48시간 동안 한 번만 쓸 수 있고, 이 화면을 벗어나면 다시 볼 수 없어요.</p>
      {code && (
        <div className="invite-code-box" role="status">
          <span className="field-label">초대 코드</span>
          <strong className="invite-code">{code}</strong>
          <span className="hint">합류할 사람이 가입한 뒤 "초대 코드로 합류"에 이 코드를 넣으면 돼요.</span>
        </div>
      )}
      <FormMessage error={error} />
      <div className="button-row">
        <button type="button" className="button button-primary" disabled={busy} onClick={() => void issue()}>
          {busy ? '만드는 중…' : code ? '새 코드 만들기' : '초대 코드 만들기'}
        </button>
      </div>
    </section>
  )
}
