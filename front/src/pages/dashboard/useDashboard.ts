import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '../../lib/api.ts'
import { isDashboard, todayIn, type Dashboard } from '../../lib/dashboard.ts'

// 대시보드 데이터 불러오기 (PRD B-7, TS §9)
// - 5분마다 다시 불러와요. 실시간 알림(useHouseholdChanges)이 오면 reload()로 다시 불러와요.
// - 고정 날짜가 아니면, 가족 시간대의 날짜가 바뀌는 순간(자정) 새 날짜로 다시 불러와요.
// - 다시 불러오기에 실패하면 마지막 데이터를 그대로 두고 오류 안내만 보여 줘요.

export const REFRESH_INTERVAL_MS = 5 * 60 * 1000
export const DATE_CHECK_INTERVAL_MS = 15 * 1000

export interface DashboardState {
  data: Dashboard | null
  // 마지막 불러오기의 오류 (성공하면 null)
  error: string | null
  loading: boolean
  // 마지막으로 성공한 시각
  updatedAt: Date | null
  // 지금 보고 있는(또는 불러오려는) 날짜
  date: string
  reload: () => void
  // 체크처럼 화면에서 바로 고친 값을 반영해요 (서버에 저장한 뒤)
  patch: (update: (data: Dashboard) => Dashboard) => void
}

export function useDashboard(fixedDate: string | null, timeZone: string): DashboardState {
  const [data, setData] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [today, setToday] = useState(() => todayIn(timeZone))
  const [reloadKey, setReloadKey] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const date = fixedDate ?? today

  // 자정 날짜 전환: 고정 날짜가 아닐 때만 주기적으로 오늘 날짜를 확인해요.
  // 날짜가 바뀌면 date가 바뀌어서 아래 effect가 새 날짜로 다시 불러와요.
  useEffect(() => {
    if (fixedDate) return
    const check = () => {
      const next = todayIn(timeZone)
      setToday((current) => (current === next ? current : next))
    }
    check()
    const timer = setInterval(check, DATE_CHECK_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [fixedDate, timeZone])

  // 5분마다 다시 불러오기
  useEffect(() => {
    const timer = setInterval(() => setReloadKey((k) => k + 1), REFRESH_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    let cancelled = false

    async function load() {
      setLoading(true)
      try {
        // 오늘 보기에서도 화면이 계산한 날짜를 보내요. 그래야 자정 직후에도 화면과 데이터의 날짜가 같아요.
        const result = await api<unknown>(`/dashboard?date=${encodeURIComponent(date)}`, { signal: controller.signal })
        if (cancelled) return
        if (!isDashboard(result)) throw new Error('bad response')
        setData(result)
        setError(null)
        setUpdatedAt(new Date())
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return
        setError(errorMessage(err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [date, reloadKey])

  const reload = useCallback(() => setReloadKey((k) => k + 1), [])
  const patch = useCallback((update: (d: Dashboard) => Dashboard) => {
    setData((current) => (current ? update(current) : current))
  }, [])

  return { data, error, loading, updatedAt, date, reload, patch }
}
