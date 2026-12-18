import { useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../../lib/supabase.ts'
import { CHANGE_EVENT, createBatcher, householdTopic, retryDelay } from '../../lib/realtime.ts'

// 가족 채널 구독 (TS §6.4, WU-13)
// - household:<가족 id> 비공개 채널의 change 알림을 1초 모아서 onChange를 한 번 불러요.
// - 연결이 끊기거나(CLOSED·CHANNEL_ERROR·TIMED_OUT) 구독이 거부되면 채널을 새로 만들어 다시 연결해요
//   (2초, 4초 … 최대 1분 간격). 브라우저가 다시 온라인이 되면 바로 시도해요.
// - 끊겼다가 다시 연결되면, 그동안 놓친 변경이 있을 수 있으니 onChange를 한 번 불러요.
// - 연결 여부와 상관없이 5분 새로고침은 useDashboard가 계속해요.

export type RealtimeStatus = 'connecting' | 'live' | 'offline'

export function useHouseholdChanges(householdId: string | null, onChange: () => void): RealtimeStatus {
  const [status, setStatus] = useState<RealtimeStatus>('connecting')
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    if (!householdId) return
    const topic = householdTopic(householdId)
    const batcher = createBatcher(() => onChangeRef.current())
    let channel: RealtimeChannel | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let attempt = 0
    let everSubscribed = false
    let live = false
    let stopped = false

    const clearRetry = () => {
      if (retryTimer !== null) clearTimeout(retryTimer)
      retryTimer = null
    }

    const dropChannel = () => {
      if (!channel) return
      const old = channel
      channel = null
      void supabase.removeChannel(old)
    }

    const scheduleRetry = () => {
      if (stopped || retryTimer !== null) return
      retryTimer = setTimeout(() => {
        retryTimer = null
        connect()
      }, retryDelay(attempt))
      attempt += 1
    }

    function connect() {
      if (stopped) return
      clearRetry()
      dropChannel()
      live = false
      const current = supabase
        .channel(topic, { config: { private: true } })
        .on('broadcast', { event: CHANGE_EVENT }, () => batcher.trigger())
      channel = current
      current.subscribe((state) => {
        // 이미 버린 채널에서 오는 상태는 무시해요.
        if (stopped || channel !== current) return
        if (state === 'SUBSCRIBED') {
          attempt = 0
          live = true
          setStatus('live')
          // 다시 연결됐으면 끊긴 동안의 변경을 반영해요.
          if (everSubscribed) batcher.trigger()
          everSubscribed = true
        } else {
          // CLOSED, CHANNEL_ERROR, TIMED_OUT
          live = false
          setStatus('offline')
          scheduleRetry()
        }
      })
    }

    const onOnline = () => {
      if (stopped || live) return
      attempt = 0
      connect()
    }

    connect()
    window.addEventListener('online', onOnline)
    return () => {
      stopped = true
      window.removeEventListener('online', onOnline)
      clearRetry()
      batcher.cancel()
      dropChannel()
      setStatus('connecting')
    }
  }, [householdId])

  return householdId ? status : 'offline'
}
