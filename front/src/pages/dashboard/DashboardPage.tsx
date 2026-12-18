import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useAuth } from '../../auth/authContext.ts'
import { ErrorScreen } from '../../components/StatusScreen.tsx'
import { api, ApiError, errorMessage } from '../../lib/api.ts'
import { DEFAULT_TIMEZONE, parseFixedDate, zonedParts, type DashboardKid, type ListItem } from '../../lib/dashboard.ts'
import { CalendarPart, Clock, KidsPart, LifePart, ListsPart, MealsPart, Panel, PanelUnavailable, WeatherPart } from './panels.tsx'
import { useDashboard } from './useDashboard.ts'
import { Slideshow } from './Slideshow.tsx'
import { useSlideshowData } from './useSlideshowData.ts'
import { mayHaveChanged, useHouseholdChanges, type ChangedTables } from './useHouseholdChanges.ts'
import './dashboard.css'

// / 대시보드 (PRD 3.1 B, TS §9): 벽 태블릿용 가로 6칸.
// - ?date=YYYY-MM-DD: 고정 날짜 보기 (샘플 데이터 확인용). 자정 전환을 하지 않아요.
// - 실시간 반영(WU-13): 가족 채널 알림을 1초 모아 다시 불러와요. 끊긴 동안에도 5분 새로고침은 계속해요.
// - 슬라이드쇼(WU-14): 대기 시간이 지나거나 야간이 되면 가족사진을 전체 화면으로 덮어요 (Slideshow.tsx).
export default function DashboardPage() {
  const { meState } = useAuth()
  const timeZone = (meState.status === 'ready' && meState.me.household?.timezone) || DEFAULT_TIMEZONE
  const householdId = (meState.status === 'ready' && meState.me.household?.id) || null
  const [searchParams] = useSearchParams()
  const fixed = parseFixedDate(searchParams.get('date'))

  if (!fixed.ok) {
    return <ErrorScreen message="날짜 형식이 올바르지 않아요. 예: ?date=2026-12-18" />
  }
  return <Dashboard fixedDate={fixed.date} timeZone={timeZone} householdId={householdId} />
}

const ACTION_MESSAGE_MS = 8000

function Dashboard({ fixedDate, timeZone, householdId }: { fixedDate: string | null; timeZone: string; householdId: string | null }) {
  const { data, error, loading, updatedAt, date, reload, patch } = useDashboard(fixedDate, timeZone)
  const slideshow = useSlideshowData()
  const { reloadPhotos, reloadSettings } = slideshow
  const onHouseholdChange = useCallback(
    (changed: ChangedTables) => {
      reload()
      if (mayHaveChanged(changed, 'photos')) reloadPhotos()
      if (mayHaveChanged(changed, 'households')) reloadSettings()
    },
    [reload, reloadPhotos, reloadSettings],
  )
  const realtime = useHouseholdChanges(householdId, onHouseholdChange)
  const realtimeOffline = householdId !== null && realtime === 'offline'
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [actionError, setActionError] = useState<string | null>(null)
  const busyRef = useRef(new Set<string>())

  useEffect(() => {
    if (!actionError) return
    const timer = setTimeout(() => setActionError(null), ACTION_MESSAGE_MS)
    return () => clearTimeout(timer)
  }, [actionError])

  // 같은 항목을 연달아 눌러도 요청은 하나씩만 보내요.
  const runAction = useCallback(async (id: string, action: () => Promise<void>) => {
    if (busyRef.current.has(id)) return
    busyRef.current.add(id)
    setBusy(new Set(busyRef.current))
    try {
      await action()
      setActionError(null)
    } catch (err) {
      setActionError(`저장하지 못했어요. ${errorMessage(err)}`)
    } finally {
      busyRef.current.delete(id)
      setBusy(new Set(busyRef.current))
    }
  }, [])

  const toggleChore = useCallback(
    (kid: DashboardKid, choreId: string) => {
      if (!data) return
      const chore = kid.chores.find((c) => c.id === choreId)
      if (!chore) return
      const nextDone = !chore.done
      const day = data.date
      void runAction(choreId, async () => {
        let totalPoints: number | null = null
        try {
          const result = await api<{ total_points: number }>(`/chores/${encodeURIComponent(choreId)}/complete?date=${day}`, {
            method: nextDone ? 'POST' : 'DELETE',
          })
          totalPoints = result.total_points
        } catch (err) {
          // 다른 기기에서 이미 체크(409)·취소(404)했으면 원하는 상태가 이미 된 것이에요. 새로 불러와 맞춰요.
          const alreadyThere = err instanceof ApiError && (nextDone ? err.status === 409 : err.status === 404)
          if (!alreadyThere) throw err
          reload()
        }
        patch((d) =>
          d.date !== day
            ? d
            : {
                ...d,
                kids: d.kids.map((k) =>
                  k.member_id !== kid.member_id
                    ? k
                    : {
                        ...k,
                        total_points: totalPoints ?? k.total_points,
                        chores: k.chores.map((c) => (c.id === choreId ? { ...c, done: nextDone } : c)),
                      },
                ),
              },
        )
      })
    },
    [data, patch, reload, runAction],
  )

  const toggleList = useCallback(
    (item: ListItem) => {
      const nextDone = !item.done
      void runAction(item.id, async () => {
        await api(`/lists/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { done: nextDone } })
        patch((d) => ({
          ...d,
          lists: {
            shopping: d.lists.shopping.map((i) => (i.id === item.id ? { ...i, done: nextDone } : i)),
            todo: d.lists.todo.map((i) => (i.id === item.id ? { ...i, done: nextDone } : i)),
          },
        }))
      })
    },
    [patch, runAction],
  )

  // 보여 주는 데이터의 날짜가 지금 보려는 날짜와 다르면(자정 직후 불러오기 실패) 오래된 데이터라고 알려요.
  const stale = data !== null && data.date !== date

  return (
    <main className="dashboard" aria-label="가족 대시보드" aria-busy={loading && !data}>
      {(error || fixedDate || stale || actionError || realtimeOffline) && (
        <div className="dashboard-notices">
          {fixedDate && <span className="notice notice-fixed">고정 날짜 보기: {fixedDate}</span>}
          {error && (
            <span className="notice notice-error" role="alert">
              {error}
              {updatedAt && ` (마지막 갱신 ${zonedParts(updatedAt, timeZone).time})`}
              {stale && ' · 지금 보이는 것은 이전 날짜의 정보예요.'}
              <button type="button" className="button button-secondary" onClick={reload} disabled={loading}>
                다시 시도
              </button>
            </span>
          )}
          {actionError && (
            <span className="notice notice-error" role="alert">
              {actionError}
            </span>
          )}
          {realtimeOffline && (
            <span className="notice notice-fixed" role="status">
              실시간 연결이 끊겨 다시 연결하는 중이에요 (그동안 5분마다 새로고침)
            </span>
          )}
        </div>
      )}

      <div className="dashboard-grid">
        <Panel id="p-clock" title="시계·날씨" className="area-clock">
          <Clock timeZone={timeZone} />
          {data ? <WeatherPart data={data} /> : <PanelUnavailable loading={loading} />}
        </Panel>

        <Panel id="p-calendar" title="이번 주 일정" className="area-calendar">
          {data ? <CalendarPart data={data} /> : <PanelUnavailable loading={loading} />}
        </Panel>

        <Panel id="p-kids" title="아이 존" className="area-kids">
          {data ? <KidsPart kids={data.kids} busy={busy} onToggleChore={toggleChore} /> : <PanelUnavailable loading={loading} />}
        </Panel>

        <Panel id="p-meals" title="오늘 급식·저녁" className="area-meals">
          {data ? <MealsPart data={data} /> : <PanelUnavailable loading={loading} />}
        </Panel>

        <Panel id="p-lists" title="장보기·할 일" className="area-lists">
          {data ? <ListsPart lists={data.lists} busy={busy} onToggle={toggleList} /> : <PanelUnavailable loading={loading} />}
        </Panel>

        <Panel id="p-life" title="메모·분리수거·기념일" className="area-life">
          {data ? <LifePart data={data} /> : <PanelUnavailable loading={loading} />}
        </Panel>
      </div>

      <Slideshow data={slideshow} timeZone={timeZone} />
    </main>
  )
}
