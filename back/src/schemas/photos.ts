import { z } from 'zod';

// 사진 API 입력 (TS §6.3, T-8). 허용 형식·크기는 family-photos 버킷 설정(WU-03)과 같아요.

export const PHOTO_BUCKET = 'family-photos';
/** 가족당 최대 장수 (T-8) */
export const PHOTO_LIMIT = 200;
/** 한 장 최대 크기 5MB (T-8, 버킷 file_size_limit과 같음) */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
/** 서명된 보기 주소 유효 시간 (TS §6.3: 1시간) */
export const PHOTO_VIEW_SECONDS = 60 * 60;
/** Supabase가 정한 서명된 업로드 주소 유효 시간 (2시간, 바꿀 수 없음) */
export const PHOTO_UPLOAD_SECONDS = 2 * 60 * 60;

export const PHOTO_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;
export type PhotoContentType = keyof typeof PHOTO_TYPES;

const EXT_TO_TYPE: Record<string, PhotoContentType> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** {household_id}/{소문자 uuid}.{jpg|png|webp}: photos.storage_path 제약·Storage 정책과 같은 규칙 */
const PATH_PATTERN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export function parsePhotoPath(path: string): { householdId: string; contentType: PhotoContentType } | null {
  const m = PATH_PATTERN.exec(path);
  return m ? { householdId: m[1], contentType: EXT_TO_TYPE[m[2]] } : null;
}

// POST /photos/upload-url
export const uploadUrlBody = z.strictObject({
  content_type: z.enum(Object.keys(PHOTO_TYPES) as [PhotoContentType, ...PhotoContentType[]], {
    message: 'JPEG, PNG, WebP 사진만 올릴 수 있어요.',
  }),
});

// POST /photos (업로드 완료 등록). 파일 크기는 받지 않고 Storage에서 직접 읽어요.
export const registerBody = z.strictObject({
  storage_path: z
    .string()
    .max(200)
    .refine((p) => parsePhotoPath(p) !== null, '사진 경로 형식이 올바르지 않아요.'),
  width: z.number().int().min(1).max(10000),
  height: z.number().int().min(1).max(10000),
});
