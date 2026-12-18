import { useCallback, useEffect, useRef, useState } from 'react'
import { zonedParts } from '../../lib/dashboard.ts'
import { isNightTime, shouldShowSlideshow, SLIDE_INTERVAL_MS, type Photo } from '../../lib/photos.ts'
import type { SlideshowData } from './useSlideshowData.ts'

// 대기 중 슬라이드쇼 (TS §9, WU-14)
// - 마지막 터치 뒤 slideshow_idle_minutes가 지나거나, 야간 시간대가 시작되면 사진을 전체 화면으로 보여 줘요.
// - 화면을 터치(또는 키 입력)하면 대시보드로 돌아와요. 그 터치는 대시보드 버튼에 전달되지 않아요.
// - 사진이 없으면(0장, 또는 보기 주소가 없으면) 켜지 않아요 (CL E-43).
// - 보기 주소(1시간)는 만료 전(45분)에 새로 받아요. 사진·가족 설정이 바뀐 알림이 와도 다시 받아요.

/** 시계가 한 번 확인하는 간격 */
const SLIDESHOW_TICK_MS = 1000
/** 사진 하나가 안 열리면 목록을 다시 받되, 너무 자주 받지 않게 */
const BROKEN_RELOAD_GAP_MS = 60 * 1000

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

export function Slideshow({ data, timeZone }: { data: SlideshowData; timeZone: string }) {
  const { photos, settings, reloadPhotos } = data
  const [now, setNow] = useState(() => Date.now())
  const [lastInput, setLastInput] = useState(() => Date.now())
  const [nightDismissed, setNightDismissed] = useState(false)
  const [index, setIndex] = useState(0)
  // 안 열리는 사진 id. 목록이 새로 오면(주소 갱신) 다시 시도하게, 어느 목록에서 생긴 것인지 함께 둬요.
  const [brokenState, setBrokenState] = useState<{ list: Photo[]; ids: ReadonlySet<string> }>({ list: photos, ids: new Set() })
  const broken = brokenState.list === photos ? brokenState.ids : new Set<string>()
  const activeRef = useRef(false)
  const wasNightRef = useRef<boolean | null>(null)
  const lastBrokenReloadRef = useRef(0)

  const night = isNightTime(zonedParts(new Date(now), timeZone).time, settings.slideshow_night_start, settings.slideshow_night_end)
  const visible = photos.filter((p) => !broken.has(p.id))
  const active = shouldShowSlideshow({
    hasPhotos: visible.length > 0,
    idleMs: now - lastInput,
    idleMinutes: settings.slideshow_idle_minutes,
    night,
    nightDismissed,
  })

  useEffect(() => {
    activeRef.current = active
  }, [active])

  // 1초마다 지금 시각을 다시 읽어요 (대기 시간·야간 판단)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), SLIDESHOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  // 야간 시간대가 새로 시작되면, 이번 밤에는 아직 터치하지 않은 것으로 해요.
  useEffect(() => {
    if (night && wasNightRef.current === false) setNightDismissed(false)
    wasNightRef.current = night
  }, [night])

  const wake = useCallback(() => {
    const t = Date.now()
    setLastInput(t)
    setNow(t)
    setNightDismissed(true)
  }, [])

  // 대시보드를 쓰는 동안의 입력(체크 버튼 터치 포함)은 모두 "터치"로 쳐요.
  // 슬라이드쇼가 떠 있을 때는 여기서 무시하고, 덮개의 클릭으로 돌아와요(아래 버튼이 눌리지 않게).
  useEffect(() => {
    const onActivity = (e: Event) => {
      if (activeRef.current) {
        if (e.type === 'keydown') wake()
        return
      }
      setLastInput(Date.now())
      setNightDismissed(true)
    }
    for (const type of ACTIVITY_EVENTS) window.addEventListener(type, onActivity, { capture: true, passive: true })
    return () => {
      for (const type of ACTIVITY_EVENTS) window.removeEventListener(type, onActivity, { capture: true })
    }
  }, [wake])

  // 사진 넘기기
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setIndex((i) => i + 1), SLIDE_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [active])

  if (!active) return null
  const photo = visible[index % visible.length]

  const onBroken = () => {
    setBrokenState({ list: photos, ids: new Set(broken).add(photo.id) })
    // 주소가 만료됐을 수 있어요. 목록을 다시 받아요.
    if (Date.now() - lastBrokenReloadRef.current > BROKEN_RELOAD_GAP_MS) {
      lastBrokenReloadRef.current = Date.now()
      reloadPhotos()
    }
  }

  return (
    <div
      className="slideshow"
      role="dialog"
      aria-modal="true"
      aria-label="가족사진 슬라이드쇼 (화면을 누르면 대시보드로 돌아가요)"
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        wake()
      }}
    >
      <img key={photo.id} className="slideshow-photo" src={photo.url ?? undefined} alt="가족사진" onError={onBroken} />
      <span className="slideshow-clock" aria-hidden="true">
        {zonedParts(new Date(now), timeZone).time}
      </span>
    </div>
  )
}
