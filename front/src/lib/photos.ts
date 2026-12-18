// 가족사진 도우미 (TS §6.3, §9, WU-14)
// - 올리기 전에 브라우저에서 줄이고(긴 변 1920px) JPEG로 다시 저장해요. 캔버스로 다시 그리면
//   위치 정보(GPS) 같은 EXIF가 하나도 남지 않아요. 그래도 한 번 더 확인하고, 남아 있으면 올리지 않아요.
// - 슬라이드쇼가 언제 켜지는지(대기 시간·야간) 계산해요.

/** 백엔드 사진 목록 한 장 (WU-08 GET /photos) */
export interface Photo {
  id: string
  storage_path: string
  uploaded_by: string | null
  width: number
  height: number
  size_bytes: number
  created_at: string
  url: string | null
}

export interface PhotoList {
  photos: Photo[]
  expires_in: number
}

export const PHOTO_BUCKET = 'family-photos'
/** 가족당 최대 장수 (T-8) */
export const PHOTO_LIMIT = 200
/** 올리는 파일 한 장 최대 크기 (T-8, 버킷 제한과 같음) */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024
/** 줄인 사진의 긴 변 (TS §6.3) */
export const MAX_EDGE = 1920
/** 고를 수 있는 원본 최대 크기. 이보다 크면 브라우저 메모리가 모자랄 수 있어 미리 안내해요 (CL E-41). */
export const MAX_SOURCE_BYTES = 50 * 1024 * 1024
/** 다시 저장할 때 품질. 5MB를 넘으면 차례로 낮춰요. */
export const JPEG_QUALITIES = [0.85, 0.75, 0.6, 0.45] as const
export const OUTPUT_TYPE = 'image/jpeg'

/** 고를 수 있는 원본 형식. 아이폰 HEIC는 그 사진을 읽을 수 있는 브라우저(사파리)에서만 돼요. */
export const SOURCE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const
export const ACCEPT_ATTR = SOURCE_TYPES.join(',')

export const NOT_IMAGE_MESSAGE = '사진 파일이 아니에요. JPEG, PNG, WebP 사진만 올릴 수 있어요.'
export const TOO_BIG_MESSAGE = `사진이 너무 커요. ${MAX_SOURCE_BYTES / 1024 / 1024}MB보다 작은 사진을 골라 주세요.`
export const CANNOT_READ_MESSAGE = '사진을 읽을 수 없어요. 파일이 손상됐거나 이 브라우저가 읽을 수 없는 형식이에요. JPEG, PNG, WebP 사진으로 올려 주세요.'

export class PhotoPrepareError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PhotoPrepareError'
  }
}

/** 고른 파일을 처리해 볼지 미리 확인해요. 문제가 없으면 null, 있으면 안내 문구. */
export function checkSourceFile(file: { type: string; size: number }): string | null {
  if (!(SOURCE_TYPES as readonly string[]).includes(file.type.toLowerCase())) return NOT_IMAGE_MESSAGE
  if (file.size <= 0) return CANNOT_READ_MESSAGE
  if (file.size > MAX_SOURCE_BYTES) return TOO_BIG_MESSAGE
  return null
}

/** 긴 변이 maxEdge를 넘으면 비율을 지켜 줄인 크기. 작은 사진은 그대로예요(키우지 않음). */
export function fitWithin(width: number, height: number, maxEdge = MAX_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= maxEdge) return { width, height }
  const scale = maxEdge / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * JPEG 안에 EXIF(APP1 "Exif") 블록이 있는지 확인해요. 위치 정보는 EXIF 안에 들어 있어요.
 * JPEG가 아니면 false (캔버스로 만든 JPEG만 검사해요).
 */
export function jpegHasExif(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false
  let i = 2
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return false
    const marker = bytes[i + 1]
    // 채우기 바이트
    if (marker === 0xff) {
      i += 1
      continue
    }
    // 길이가 없는 표시
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2
      continue
    }
    // 이미지 데이터 시작(SOS)·끝(EOI): 그 뒤에는 메타데이터가 없어요.
    if (marker === 0xda || marker === 0xd9) return false
    const length = (bytes[i + 2] << 8) | bytes[i + 3]
    if (length < 2) return false
    if (
      marker === 0xe1 &&
      length >= 8 &&
      bytes[i + 4] === 0x45 && // E
      bytes[i + 5] === 0x78 && // x
      bytes[i + 6] === 0x69 && // i
      bytes[i + 7] === 0x66 // f
    ) {
      return true
    }
    i += 2 + length
  }
  return false
}

export interface PreparedPhoto {
  blob: Blob
  width: number
  height: number
}

async function decode(file: Blob): Promise<ImageBitmap> {
  try {
    // 휴대폰 사진의 회전 정보는 그리기 전에 적용해요(다시 저장하면 회전 정보도 사라지니까요).
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new PhotoPrepareError(CANNOT_READ_MESSAGE)
  }
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, OUTPUT_TYPE, quality))
}

/**
 * 사진을 줄이고 JPEG로 다시 저장해요 (위치 정보 등 EXIF 없음).
 * - 이미지가 아니거나(확장자만 .jpg인 PDF 등) 읽을 수 없으면 PhotoPrepareError
 * - 5MB 이하가 될 때까지 품질을 낮춰요.
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const problem = checkSourceFile(file)
  if (problem) throw new PhotoPrepareError(problem)

  const bitmap = await decode(file)
  try {
    const size = fitWithin(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new PhotoPrepareError(CANNOT_READ_MESSAGE)
    // PNG의 투명한 부분은 JPEG에서 검게 나오지 않게 흰색으로 채워요.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, size.width, size.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, size.width, size.height)

    for (const quality of JPEG_QUALITIES) {
      const blob = await toBlob(canvas, quality)
      if (!blob) break
      if (blob.size > PHOTO_MAX_BYTES) continue
      // 캔버스가 만든 JPEG에는 EXIF가 없어야 해요. 혹시 남아 있으면 올리지 않아요.
      if (jpegHasExif(new Uint8Array(await blob.arrayBuffer()))) {
        throw new PhotoPrepareError('사진의 위치 정보를 지우지 못했어요. 다른 브라우저로 다시 시도해 주세요.')
      }
      return { blob, width: size.width, height: size.height }
    }
    throw new PhotoPrepareError('사진을 5MB 이하로 줄이지 못했어요. 다른 사진을 골라 주세요.')
  } finally {
    bitmap.close()
  }
}

// ── 슬라이드쇼 (TS §9) ──────────────────────────────────────────

/** 한 장을 보여 주는 시간 */
export const SLIDE_INTERVAL_MS = 10 * 1000
/** 보기 주소(1시간)가 끝나기 전에 새로 받는 비율: 만료 시간의 75% (45분) */
export const URL_REFRESH_RATIO = 0.75

/** 보기 주소를 다시 받을 때까지 기다릴 시간(ms). 서버가 준 유효 시간(초)의 75%, 최소 1분. */
export function urlRefreshDelay(expiresInSeconds: number): number {
  const seconds = Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds : 3600
  return Math.max(60 * 1000, Math.floor(seconds * 1000 * URL_REFRESH_RATIO))
}

/** "HH:MM" 또는 "HH:MM:SS" → 0시부터 지난 분. 형식이 틀리면 null. */
export function minutesOfDay(time: string | null | undefined): number | null {
  if (!time) return null
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(time)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

/**
 * 지금(가족 시간대의 "HH:MM")이 야간 시간대인지.
 * - 시작이 끝보다 늦으면 자정을 넘는 구간이에요 (예: 22:00~07:00).
 * - 둘 중 하나라도 없거나 같으면 야간 전환을 하지 않아요.
 */
export function isNightTime(now: string, start: string | null, end: string | null): boolean {
  const n = minutesOfDay(now)
  const s = minutesOfDay(start)
  const e = minutesOfDay(end)
  if (n === null || s === null || e === null || s === e) return false
  return s < e ? n >= s && n < e : n >= s || n < e
}

export interface SlideshowInput {
  /** 보여 줄 수 있는 사진이 있는지 (0장이면 켜지 않음, CL E-43) */
  hasPhotos: boolean
  /** 마지막 터치 뒤 지난 시간(ms) */
  idleMs: number
  /** 가족 설정의 대기 시간(분) */
  idleMinutes: number
  /** 지금 야간 시간대인지 */
  night: boolean
  /** 이번 야간 시간대에 이미 터치해서 대시보드로 돌아왔는지 */
  nightDismissed: boolean
}

/** 슬라이드쇼를 보여 줄지: 사진이 있고, (대기 시간이 지났거나 야간이 되고 아직 터치하지 않았으면) */
export function shouldShowSlideshow(input: SlideshowInput): boolean {
  if (!input.hasPhotos) return false
  const idleLimit = Math.max(1, input.idleMinutes) * 60 * 1000
  if (input.idleMs >= idleLimit) return true
  return input.night && !input.nightDismissed
}

/** 서버 응답이 사진 목록 모양인지 (보기 주소가 있는 사진만 슬라이드쇼에 써요) */
export function isPhotoList(value: unknown): value is PhotoList {
  const v = value as Partial<PhotoList> | null
  return !!v && Array.isArray(v.photos) && typeof v.expires_in === 'number'
}
