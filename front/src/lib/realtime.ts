// 실시간 반영 도우미 (TS §6.4, WU-13)
// - DB 트리거가 비공개 채널 household:<가족 id>로 이벤트 change를 보내요. 내용은 { table, op }뿐이에요.
// - 화면은 알림 내용을 쓰지 않고, 잠깐 모았다가 대시보드 API를 다시 불러요.

export const CHANGE_EVENT = 'change'
// 알림을 받은 뒤 다시 불러오기까지 기다리는 시간. 그동안 온 알림은 한 번으로 묶어요.
export const CHANGE_DELAY_MS = 1000
// 연결이 끊겼을 때 다시 연결을 시도하는 간격 (점점 늘려서 최대 1분)
export const RETRY_BASE_MS = 2000
export const RETRY_MAX_MS = 60 * 1000

export function householdTopic(householdId: string): string {
  return `household:${householdId}`
}

// n번째(0부터) 다시 연결 시도 전에 기다릴 시간: 2초, 4초, 8초 … 최대 60초
export function retryDelay(attempt: number): number {
  const n = Math.max(0, Math.floor(attempt))
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(n, 10))
}

export interface Batcher {
  // 알림 하나를 받았어요. 처음 받은 때부터 delay 뒤에 한 번만 run을 불러요.
  trigger: () => void
  cancel: () => void
}

// 여러 알림을 한 번으로 묶어요. 첫 알림부터 delay를 재고, 그사이 알림으로 기다림을 늘리지 않아요
// (알림이 계속 와도 최대 delay마다 한 번은 다시 불러요).
export function createBatcher(run: () => void, delayMs = CHANGE_DELAY_MS): Batcher {
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    trigger() {
      if (timer !== null) return
      timer = setTimeout(() => {
        timer = null
        run()
      }, delayMs)
    },
    cancel() {
      if (timer !== null) clearTimeout(timer)
      timer = null
    },
  }
}
