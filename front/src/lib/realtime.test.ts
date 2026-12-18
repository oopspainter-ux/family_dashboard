import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHANGE_DELAY_MS, RETRY_MAX_MS, createBatcher, householdTopic, retryDelay } from './realtime.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('householdTopic', () => {
  it('가족 채널 이름은 household:<가족 id>', () => {
    expect(householdTopic('a4a4a4a4-0000-4000-8000-0000000000aa')).toBe('household:a4a4a4a4-0000-4000-8000-0000000000aa')
  })
})

describe('retryDelay', () => {
  it('2초부터 두 배씩 늘리고 최대 1분', () => {
    expect([0, 1, 2, 3, 4, 5].map(retryDelay)).toEqual([2000, 4000, 8000, 16000, 32000, RETRY_MAX_MS])
    expect(retryDelay(100)).toBe(RETRY_MAX_MS)
    expect(retryDelay(-1)).toBe(2000)
  })
})

describe('createBatcher', () => {
  it('1초 안에 온 알림 여러 개는 한 번으로 묶어요', () => {
    vi.useFakeTimers()
    const run = vi.fn()
    const batcher = createBatcher(run)
    batcher.trigger()
    vi.advanceTimersByTime(300)
    batcher.trigger()
    batcher.trigger()
    expect(run).not.toHaveBeenCalled()
    vi.advanceTimersByTime(CHANGE_DELAY_MS - 300)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('알림이 계속 와도 첫 알림부터 1초마다 한 번은 불러요', () => {
    vi.useFakeTimers()
    const run = vi.fn()
    const batcher = createBatcher(run)
    for (let i = 0; i < 25; i += 1) {
      batcher.trigger()
      vi.advanceTimersByTime(100)
    }
    expect(run.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('cancel하면 부르지 않아요', () => {
    vi.useFakeTimers()
    const run = vi.fn()
    const batcher = createBatcher(run)
    batcher.trigger()
    batcher.cancel()
    vi.advanceTimersByTime(CHANGE_DELAY_MS * 2)
    expect(run).not.toHaveBeenCalled()
  })
})
