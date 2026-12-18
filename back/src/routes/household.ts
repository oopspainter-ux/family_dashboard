import { Router } from 'express';
import { mapDbError, notFound } from '../lib/dbErrors.js';
import { getAuth } from '../middleware/auth.js';
import { getHousehold, loadHousehold, requireAdmin, requireHousehold } from '../middleware/household.js';
import { validate, validBody } from '../middleware/validate.js';
import { householdUpdate } from '../schemas/household.js';
import { deleteHouseholdBody } from '../schemas/admin.js';
import { type AdminService } from '../services/admin.js';
import { AppError } from '../lib/errors.js';
import { requireAdminService } from './adminGuard.js';

const COLUMNS =
  'id, name, region_name, latitude, longitude, timezone, recycling_weekdays, ' +
  'slideshow_idle_minutes, slideshow_night_start, slideshow_night_end, created_at';

// /api/v1/household: 내 가족 설정 (TS §8)
//   GET   /   조회 (가족 누구나)
//   PATCH /   변경 (관리자): 이름, 지역·좌표, 시간대, 분리수거 요일, 슬라이드쇼 설정
//   DELETE /  가족 삭제 (관리자, 가족 이름 재입력): Storage 파일 → 가족 행 (TS §6.5)
export function householdRouter(admin: AdminService) {
  const router = Router();
  router.use(loadHousehold, requireHousehold);

  router.get('/', async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { data, error } = await supabase.from('households').select(COLUMNS).eq('id', householdId).maybeSingle();
    if (error) throw mapDbError(error);
    if (!data) throw notFound('가족을 찾을 수 없어요.');
    res.json({ household: data });
  });

  router.patch('/', requireAdmin, validate({ body: householdUpdate }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const body = validBody(req, householdUpdate);
    const { data, error } = await supabase
      .from('households')
      .update(body)
      .eq('id', householdId)
      .select(COLUMNS)
      .maybeSingle();
    if (error) throw mapDbError(error);
    if (!data) throw notFound('가족을 찾을 수 없어요.');
    res.json({ household: data });
  });

  router.delete(
    '/',
    requireAdmin,
    requireAdminService(admin),
    validate({ body: deleteHouseholdBody }),
    async (req, res) => {
      const { supabase } = getAuth(req);
      const { householdId } = getHousehold(req);
      const { name } = validBody(req, deleteHouseholdBody);

      // 가족 이름은 사용자 토큰으로 읽어요 (RLS: 자기 가족만 보임).
      const { data, error } = await supabase.from('households').select('name').eq('id', householdId).maybeSingle();
      if (error) throw mapDbError(error);
      if (!data) throw notFound('가족을 찾을 수 없어요.');
      if (name !== (data.name as string).trim()) {
        throw new AppError(400, 'CONFIRMATION_MISMATCH', '가족 이름이 맞지 않아요. 정확히 다시 입력해 주세요.');
      }

      await admin.deleteHousehold(householdId);
      res.status(204).end();
    },
  );

  return router;
}
