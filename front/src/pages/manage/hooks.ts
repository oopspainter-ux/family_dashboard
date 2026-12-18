import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../../auth/authContext.ts'
import { api, describeError } from '../../lib/api.ts'
import { DEFAULT_TIMEZONE } from '../../lib/dashboard.ts'
import type { FullMember } from '../../lib/manage.ts'

// 관리 화면 공통 도우미 (데이터 불러오기·저장)

/** 가족 시간대와 내가 관리자인지 */
export function useHouseholdInfo() {
  const { meState } = useAuth()
  const me = meState.status === 'ready' ? meState.me : null
  return {
    timeZone: me?.household?.timezone || DEFAULT_TIMEZONE,
    isAdmin: me?.member?.role === 'admin',
  }
}

export type LoadState<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T }

/**
 * GET 한 번으로 불러오는 데이터. key(주소 등)가 바뀌거나 reload()를 부르면 다시 불러와요.
 * 다시 불러오는 동안·실패해도 이전 값을 그대로 보여 줘요(화면이 깜빡이지 않게).
 */
export function useLoad<T>(key: string, load: () => Promise<T>) {
  const [state, setState] = useState<LoadState<T>>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)
  const loadRef = useRef(load)

  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    let alive = true
    loadRef.current().then(
      (data) => {
        if (alive) setState({ status: 'ready', data })
      },
      (error: unknown) => {
        if (alive) setState((prev) => (prev.status === 'ready' ? prev : { status: 'error', message: describeError(error) }))
      },
    )
    return () => {
      alive = false
    }
  }, [key, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  return { state, reload }
}

/** 가족 구성원 목록 */
export function useMembers() {
  return useLoad('members', () => api<{ members: FullMember[] }>('/members').then((r) => r.members))
}

/**
 * 저장·삭제 같은 요청을 한 번에 하나만 보내고, 실패하면 서버가 알려 준 이유를 보여 줘요.
 * labels: 칸 이름 (서버 오류의 path → 화면 이름)
 */
export function useSubmit(labels: Record<string, string> = {}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const busyRef = useRef(false)
  const labelsRef = useRef(labels)

  const submit = useCallback(async (action: () => Promise<unknown>, doneMessage: string | null = null): Promise<boolean> => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setError(null)
    setDone(null)
    try {
      await action()
      setDone(doneMessage)
      return true
    } catch (err) {
      setError(describeError(err, labelsRef.current))
      return false
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [])

  const clear = useCallback(() => {
    setError(null)
    setDone(null)
  }, [])

  return { busy, error, done, submit, setError, clear }
}
