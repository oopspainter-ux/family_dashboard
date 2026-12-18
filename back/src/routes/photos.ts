import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Router } from 'express';
import { mapDbError, notFound } from '../lib/dbErrors.js';
import { AppError } from '../lib/errors.js';
import { log } from '../lib/logger.js';
import { getAuth } from '../middleware/auth.js';
import { getHousehold, loadHousehold, requireHousehold } from '../middleware/household.js';
import { validate, validBody, validParams } from '../middleware/validate.js';
import { idParams } from '../schemas/common.js';
import {
  parsePhotoPath,
  PHOTO_BUCKET,
  PHOTO_LIMIT,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  PHOTO_UPLOAD_SECONDS,
  PHOTO_VIEW_SECONDS,
  registerBody,
  uploadUrlBody,
} from '../schemas/photos.js';

const COLUMNS = 'id, storage_path, uploaded_by, width, height, size_bytes, created_at';

const limitReached = () =>
  new AppError(409, 'PHOTO_LIMIT_REACHED', `사진은 가족당 ${PHOTO_LIMIT}장까지 올릴 수 있어요. 다른 사진을 지운 뒤 올려 주세요.`);

const uploadMissing = () => new AppError(400, 'UPLOAD_NOT_FOUND', '올린 사진 파일을 찾을 수 없어요. 다시 올려 주세요.');

// Storage 오류는 내용을 밖으로 내보내지 않아요.
function storageFailed(step: string, error: { name?: string; status?: number; statusCode?: string } | null) {
  const wrapped = new Error(`storage ${step} failed (${error?.statusCode ?? error?.status ?? error?.name ?? 'unknown'})`);
  wrapped.name = 'StorageError';
  return wrapped;
}

async function countRows(supabase: SupabaseClient, householdId: string): Promise<number> {
  const { count, error } = await supabase
    .from('photos')
    .select('id', { count: 'exact', head: true })
    .eq('household_id', householdId);
  if (error) throw mapDbError(error);
  return count ?? 0;
}

// Storage에 실제로 있는 파일 (등록 전·등록 안 한 파일 포함)
async function listFiles(supabase: SupabaseClient, householdId: string) {
  const { data, error } = await supabase.storage.from(PHOTO_BUCKET).list(householdId, { limit: PHOTO_LIMIT + 1 });
  if (error) throw storageFailed('list', error);
  return (data ?? []).filter((o) => o.id);
}

/**
 * 남은 파일 정리 (WU-15, 사용자 결정): 업로드 주소 유효 시간(2시간)이 지났는데도 photos 행이 없는 파일은
 * 등록에 실패했거나 Storage에 직접 올린 파일이라 화면에서 지울 수 없어요. 장수 제한에 걸리지 않게 지워요.
 * 정리 실패는 발급을 막지 않아요(경고 로그만). 돌려주는 값은 정리 뒤 남은 파일 수예요.
 */
export async function countFilesAfterCleanup(
  supabase: SupabaseClient,
  householdId: string,
  now = Date.now(),
): Promise<number> {
  const files = await listFiles(supabase, householdId);
  const cutoff = now - PHOTO_UPLOAD_SECONDS * 1000;
  const old = files.filter((f) => {
    const created = Date.parse(f.created_at ?? '');
    return Number.isFinite(created) && created < cutoff;
  });
  if (old.length === 0) return files.length;

  const { data: rows, error } = await supabase
    .from('photos')
    .select('storage_path')
    .eq('household_id', householdId)
    .limit(PHOTO_LIMIT + 1);
  if (error) throw mapDbError(error);
  const registered = new Set((rows ?? []).map((r) => r.storage_path as string));
  const orphans = old.map((f) => `${householdId}/${f.name}`).filter((p) => !registered.has(p));
  if (orphans.length === 0) return files.length;

  const { data: removed, error: removeError } = await supabase.storage.from(PHOTO_BUCKET).remove(orphans);
  if (removeError) {
    log('warn', 'orphan photo cleanup failed', { status: removeError.name });
    return files.length;
  }
  log('info', 'orphan photos removed', { householdId, count: removed?.length ?? 0 });
  return files.length - (removed?.length ?? 0);
}

async function removeFile(supabase: SupabaseClient, path: string) {
  const { error } = await supabase.storage.from(PHOTO_BUCKET).remove([path]);
  if (error) log('warn', 'photo file remove failed', { status: error.name });
}

// /api/v1/photos (TS §6.3, §8). 파일은 백엔드를 거치지 않고 Storage로 바로 오가요.
// 모든 Storage 호출은 사용자 토큰으로 해요 → family-photos 정책(자기 가족 폴더만)이 그대로 걸려요.
//   POST   /upload-url  형식·장수 확인 → 서명된 업로드 주소 (201)
//   POST   /            업로드 완료 등록: 파일 존재·형식·크기 확인 → photos 행 (201)
//   GET    /            목록 + 서명된 보기 주소(1시간)
//   DELETE /:id         파일 + 정보 삭제 (204)
export function photosRouter() {
  const router = Router();
  router.use(loadHousehold, requireHousehold);

  router.post('/upload-url', validate({ body: uploadUrlBody }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { content_type } = validBody(req, uploadUrlBody);

    // 등록된 사진 수와 Storage 파일 수 중 큰 값으로 확인해요 (등록 안 하고 쌓인 파일도 셈).
    // 파일 수는 2시간 넘게 등록되지 않은 파일을 정리한 뒤에 세요.
    const [rows, files] = await Promise.all([
      countRows(supabase, householdId),
      countFilesAfterCleanup(supabase, householdId),
    ]);
    if (Math.max(rows, files) >= PHOTO_LIMIT) throw limitReached();

    const path = `${householdId}/${randomUUID()}.${PHOTO_TYPES[content_type]}`;
    const { data, error } = await supabase.storage.from(PHOTO_BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw storageFailed('signed upload url', error);

    res.status(201).json({
      upload: {
        storage_path: path,
        signed_url: data.signedUrl,
        token: data.token,
        content_type,
        max_bytes: PHOTO_MAX_BYTES,
        expires_in: PHOTO_UPLOAD_SECONDS,
      },
    });
  });

  router.post('/', validate({ body: registerBody }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const body = validBody(req, registerBody);
    const parsed = parsePhotoPath(body.storage_path)!;
    // 다른 가족 폴더는 존재 여부도 알려 주지 않아요.
    if (parsed.householdId !== householdId) throw uploadMissing();

    const { data: info, error: infoError } = await supabase.storage.from(PHOTO_BUCKET).info(body.storage_path);
    if (infoError || !info) {
      // 파일이 없으면 Storage가 status 400(statusCode "404")으로 답해요. 그 밖의 오류는 500.
      const e = infoError as { status?: number; statusCode?: string } | null;
      if (!e || e.status === 404 || e.statusCode === '404') throw uploadMissing();
      throw storageFailed('info', infoError);
    }

    // 버킷도 막지만, 등록할 때 한 번 더 확인해요 (WU-03 인계 메모).
    const size = Number(info.size ?? info.metadata?.size ?? 0);
    const contentType = String(info.contentType ?? info.metadata?.mimetype ?? '');
    if (contentType !== parsed.contentType || !(size >= 1 && size <= PHOTO_MAX_BYTES)) {
      await removeFile(supabase, body.storage_path);
      throw new AppError(400, 'INVALID_PHOTO', 'JPEG, PNG, WebP 형식의 5MB 이하 사진만 올릴 수 있어요.');
    }

    // 업로드 주소를 여러 개 받아 한꺼번에 올린 경우까지 막아요.
    if ((await countRows(supabase, householdId)) >= PHOTO_LIMIT) {
      await removeFile(supabase, body.storage_path);
      throw limitReached();
    }

    const { data, error } = await supabase
      .from('photos')
      .insert({
        household_id: householdId,
        storage_path: body.storage_path,
        width: body.width,
        height: body.height,
        size_bytes: size,
      })
      .select(COLUMNS)
      .single();
    if (error) throw mapDbError(error, { conflict: '이미 등록된 사진이에요.' });
    res.status(201).json({ photo: data });
  });

  router.get('/', async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { data: rows, error } = await supabase
      .from('photos')
      .select(COLUMNS)
      .eq('household_id', householdId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .limit(PHOTO_LIMIT);
    if (error) throw mapDbError(error);

    const urls = new Map<string, string | null>();
    if (rows.length > 0) {
      const { data: signed, error: signError } = await supabase.storage
        .from(PHOTO_BUCKET)
        .createSignedUrls(
          rows.map((r) => r.storage_path as string),
          PHOTO_VIEW_SECONDS,
        );
      if (signError) throw storageFailed('signed urls', signError);
      for (const s of signed ?? []) if (s.path) urls.set(s.path, s.error ? null : s.signedUrl);
    }

    res.json({
      photos: rows.map((r) => ({ ...r, url: urls.get(r.storage_path as string) ?? null })),
      expires_in: PHOTO_VIEW_SECONDS,
    });
  });

  router.delete('/:id', validate({ params: idParams }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { id } = validParams(req, idParams);

    const { data: row, error } = await supabase
      .from('photos')
      .select('id, storage_path')
      .eq('household_id', householdId)
      .eq('id', id)
      .maybeSingle();
    if (error) throw mapDbError(error);
    if (!row) throw notFound('사진을 찾을 수 없어요.');

    // 파일 먼저 지우고 정보를 지워요. 파일이 이미 없으면 remove는 빈 결과로 성공해요(다시 실행해도 안전).
    const { error: removeError } = await supabase.storage.from(PHOTO_BUCKET).remove([row.storage_path as string]);
    if (removeError) throw storageFailed('remove', removeError);

    const { error: deleteError } = await supabase.from('photos').delete().eq('household_id', householdId).eq('id', id);
    if (deleteError) throw mapDbError(deleteError);
    res.status(204).end();
  });

  return router;
}
