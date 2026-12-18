import { describe, expect, it } from 'vitest'
import {
  CANNOT_READ_MESSAGE,
  checkSourceFile,
  fitWithin,
  isNightTime,
  jpegHasExif,
  MAX_SOURCE_BYTES,
  minutesOfDay,
  NOT_IMAGE_MESSAGE,
  shouldShowSlideshow,
  TOO_BIG_MESSAGE,
  urlRefreshDelay,
} from './photos.ts'

// 아주 작은 JPEG 머리 부분: SOI + (APP0 JFIF) + [APP1 Exif] + SOS
function jpeg({ exif, app0 = true }: { exif: boolean; app0?: boolean }): Uint8Array {
  const parts: number[] = [0xff, 0xd8]
  if (app0) parts.push(0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00)
  if (exif) {
    // "Exif\0\0" + TIFF 머리 일부 (GPS 정보가 들어가는 블록)
    const body = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08]
    const len = body.length + 2
    parts.push(0xff, 0xe1, len >> 8, len & 0xff, ...body)
  }
  parts.push(0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00)
  // 이미지 데이터 안에 우연히 "Exif" 글자가 있어도 메타데이터가 아니에요.
  parts.push(0x45, 0x78, 0x69, 0x66, 0xff, 0xd9)
  return new Uint8Array(parts)
}

describe('checkSourceFile: 고른 파일 미리 확인 (CL E-40, E-41)', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'IMAGE/JPEG'])('%s는 처리해 봐요', (type) => {
    expect(checkSourceFile({ type, size: 1000 })).toBeNull()
  })

  it.each(['application/pdf', 'text/html', 'application/x-msdownload', 'image/svg+xml', 'image/gif', ''])('%s는 거부해요', (type) => {
    expect(checkSourceFile({ type, size: 1000 })).toBe(NOT_IMAGE_MESSAGE)
  })

  it('5MB를 넘는 원본(20MB)도 줄이려고 받아요. 50MB를 넘으면 안내해요', () => {
    expect(checkSourceFile({ type: 'image/jpeg', size: 20 * 1024 * 1024 })).toBeNull()
    expect(checkSourceFile({ type: 'image/jpeg', size: MAX_SOURCE_BYTES })).toBeNull()
    expect(checkSourceFile({ type: 'image/jpeg', size: MAX_SOURCE_BYTES + 1 })).toBe(TOO_BIG_MESSAGE)
    expect(checkSourceFile({ type: 'image/jpeg', size: 0 })).toBe(CANNOT_READ_MESSAGE)
  })
})

describe('fitWithin: 긴 변 1920px로 줄이기', () => {
  it('가로·세로 사진 모두 비율을 지켜 줄여요', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1920, height: 1440 })
    expect(fitWithin(3024, 4032)).toEqual({ width: 1440, height: 1920 })
    expect(fitWithin(8000, 10)).toEqual({ width: 1920, height: 2 })
  })

  it('작은 사진은 키우지 않아요', () => {
    expect(fitWithin(1920, 1080)).toEqual({ width: 1920, height: 1080 })
    expect(fitWithin(640, 480)).toEqual({ width: 640, height: 480 })
  })
})

describe('jpegHasExif: 위치 정보가 들어가는 EXIF 블록 찾기', () => {
  it('EXIF가 있으면 true, 없으면 false', () => {
    expect(jpegHasExif(jpeg({ exif: true }))).toBe(true)
    expect(jpegHasExif(jpeg({ exif: true, app0: false }))).toBe(true)
    expect(jpegHasExif(jpeg({ exif: false }))).toBe(false)
  })

  it('JPEG가 아니거나 잘린 파일은 false', () => {
    expect(jpegHasExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false)
    expect(jpegHasExif(new Uint8Array([0xff, 0xd8]))).toBe(false)
    expect(jpegHasExif(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00]))).toBe(false)
  })
})

describe('야간 시간대', () => {
  it('minutesOfDay는 HH:MM, HH:MM:SS를 읽어요', () => {
    expect(minutesOfDay('22:00:00')).toBe(22 * 60)
    expect(minutesOfDay('07:30')).toBe(7 * 60 + 30)
    expect(minutesOfDay('24:00')).toBeNull()
    expect(minutesOfDay(null)).toBeNull()
  })

  it('자정을 넘는 구간 (22시~7시)', () => {
    const night = (t: string) => isNightTime(t, '22:00:00', '07:00:00')
    expect(night('21:59')).toBe(false)
    expect(night('22:00')).toBe(true)
    expect(night('00:00')).toBe(true)
    expect(night('06:59')).toBe(true)
    expect(night('07:00')).toBe(false)
    expect(night('12:00')).toBe(false)
  })

  it('자정을 넘지 않는 구간 (13시~14시)', () => {
    expect(isNightTime('13:30', '13:00', '14:00')).toBe(true)
    expect(isNightTime('14:00', '13:00', '14:00')).toBe(false)
  })

  it('설정이 없거나 시작과 끝이 같으면 야간 전환을 하지 않아요', () => {
    expect(isNightTime('23:00', null, null)).toBe(false)
    expect(isNightTime('23:00', '22:00', null)).toBe(false)
    expect(isNightTime('23:00', '22:00', '22:00')).toBe(false)
  })
})

describe('shouldShowSlideshow', () => {
  const base = { hasPhotos: true, idleMs: 0, idleMinutes: 5, night: false, nightDismissed: false }

  it('대기 시간이 지나면 켜져요', () => {
    expect(shouldShowSlideshow({ ...base, idleMs: 5 * 60 * 1000 - 1 })).toBe(false)
    expect(shouldShowSlideshow({ ...base, idleMs: 5 * 60 * 1000 })).toBe(true)
  })

  it('야간이 되면 바로 켜지고, 그 밤에 터치했으면 대기 시간을 따라요', () => {
    expect(shouldShowSlideshow({ ...base, night: true })).toBe(true)
    expect(shouldShowSlideshow({ ...base, night: true, nightDismissed: true })).toBe(false)
    expect(shouldShowSlideshow({ ...base, night: true, nightDismissed: true, idleMs: 5 * 60 * 1000 })).toBe(true)
  })

  it('사진이 0장이면 켜지지 않아요 (CL E-43)', () => {
    expect(shouldShowSlideshow({ ...base, hasPhotos: false, idleMs: 60 * 60 * 1000, night: true })).toBe(false)
  })
})

describe('urlRefreshDelay: 보기 주소 만료 전 갱신', () => {
  it('1시간짜리 주소는 45분 뒤에 새로 받아요', () => {
    expect(urlRefreshDelay(3600)).toBe(45 * 60 * 1000)
  })

  it('이상한 값이면 1시간으로 보고, 최소 1분', () => {
    expect(urlRefreshDelay(Number.NaN)).toBe(45 * 60 * 1000)
    expect(urlRefreshDelay(10)).toBe(60 * 1000)
  })
})
