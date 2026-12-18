import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api.ts'
import type { HouseholdSettings } from '../../lib/manage.ts'
import { isPhotoList, urlRefreshDelay, type Photo } from '../../lib/photos.ts'

// 슬라이드쇼에 쓸 사진 목록과 가족 설정 불러오기 (WU-14)
// - 사진 보기 주소(1시간)는 만료 전(45분)에 새로 받아요. 실패하면 1분 뒤 다시 시도해요.
// - 실시간 알림으로 사진·가족 설정이 바뀌면 DashboardPage가 reloadPhotos·reloadSettings를 불러요.

type SlideshowSettings = Pick<HouseholdSettings, 'slideshow_idle_minutes' | 'slideshow_night_start' | 'slideshow_night_end'>

const DEFAULT_SETTINGS: SlideshowSettings = { slideshow_idle_minutes: 5, slideshow_night_start: null, slideshow_night_end: null }

export interface SlideshowData {
  photos: Photo[]
  settings: SlideshowSettings
  reloadPhotos: () => void
  reloadSettings: () => void
}

/** 슬라이드쇼에 쓸 사진 목록(보기 주소)과 가족 설정. 실패하면 마지막 값을 그대로 써요. */
export function useSlideshowData(): SlideshowData {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [settings, setSettings] = useState<SlideshowSettings>(DEFAULT_SETTINGS)
  const [photoKey, setPhotoKey] = useState(0)
  const [settingsKey, setSettingsKey] = useState(0)

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    // 실패하면 1분 뒤 다시 시도해요.
    let next = 60 * 1000
    api<unknown>('/photos')
      .then((result) => {
        if (!alive || !isPhotoList(result)) return
        setPhotos(result.photos.filter((p) => typeof p.url === 'string' && p.url))
        next = urlRefreshDelay(result.expires_in)
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) timer = setTimeout(() => setPhotoKey((k) => k + 1), next)
      })
    return () => {
      alive = false
      if (timer !== null) clearTimeout(timer)
    }
  }, [photoKey])

  useEffect(() => {
    let alive = true
    api<{ household?: Partial<HouseholdSettings> }>('/household')
      .then((result) => {
        const h = result?.household
        if (!alive || !h || typeof h.slideshow_idle_minutes !== 'number') return
        setSettings({
          slideshow_idle_minutes: h.slideshow_idle_minutes,
          slideshow_night_start: h.slideshow_night_start ?? null,
          slideshow_night_end: h.slideshow_night_end ?? null,
        })
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [settingsKey])

  const reloadPhotos = useCallback(() => setPhotoKey((k) => k + 1), [])
  const reloadSettings = useCallback(() => setSettingsKey((k) => k + 1), [])
  return { photos, settings, reloadPhotos, reloadSettings }
}

