import { Router } from 'express';
import { AppError, forbidden } from '../lib/errors.js';
import { mapDbError, notFound } from '../lib/dbErrors.js';
import { getAuth } from '../middleware/auth.js';
import { getHousehold, loadHousehold, requireAdmin, requireHousehold } from '../middleware/household.js';
import { validate, validBody, validParams } from '../middleware/validate.js';
import { idParams } from '../schemas/common.js';
import { childCreate, memberUpdate } from '../schemas/members.js';

// user_id는 응답에 넣지 않아요. 계정이 있는 구성원인지는 role(child = 계정 없음)로 알 수 있어요.
const COLUMNS = 'id, household_id, display_name, color, role, neis_office_code, neis_school_code, school_name, created_at';
const MISSING = '구성원을 찾을 수 없어요.';

// /api/v1/members: 구성원 관리 (TS §5.3, §8)
//   GET    /       목록 (가족 누구나)          GET /:id  하나
//   POST   /       아이 프로필 추가 (관리자)  → 부모는 초대 코드로만 합류
//   PATCH  /:id    이름·색·학교 연결 수정 (관리자는 누구나, 부모는 본인만)
//   DELETE /:id    구성원 삭제 (관리자, 자기 자신은 안 됨 → 탈퇴는 WU-08)
// DB의 RLS·컬럼 권한도 같은 규칙이라, 백엔드를 거치지 않아도 같은 제한이 걸려요.
export function membersRouter() {
  const router = Router();
  router.use(loadHousehold, requireHousehold);

  router.get('/', async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { data, error } = await supabase
      .from('household_members')
      .select(COLUMNS)
      .eq('household_id', householdId)
      .order('created_at')
      .order('id');
    if (error) throw mapDbError(error);
    res.json({ members: data });
  });

  router.get('/:id', validate({ params: idParams }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { id } = validParams(req, idParams);
    const { data, error } = await supabase
      .from('household_members')
      .select(COLUMNS)
      .eq('household_id', householdId)
      .eq('id', id)
      .maybeSingle();
    if (error) throw mapDbError(error);
    if (!data) throw notFound(MISSING);
    res.json({ member: data });
  });

  router.post('/', requireAdmin, validate({ body: childCreate }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const body = validBody(req, childCreate);
    const { data, error } = await supabase
      .from('household_members')
      .insert({ ...body, household_id: householdId, role: 'child' })
      .select(COLUMNS)
      .single();
    if (error) throw mapDbError(error);
    res.status(201).json({ member: data });
  });

  router.patch('/:id', validate({ params: idParams, body: memberUpdate }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId, memberId, role } = getHousehold(req);
    const { id } = validParams(req, idParams);
    const body = validBody(req, memberUpdate);
    if (role !== 'admin' && id !== memberId) throw forbidden('다른 구성원 정보는 가족 관리자만 바꿀 수 있어요.');

    const { data, error } = await supabase
      .from('household_members')
      .update(body)
      .eq('household_id', householdId)
      .eq('id', id)
      .select(COLUMNS)
      .maybeSingle();
    if (error) throw mapDbError(error); // 아이가 아닌 구성원에 학교 정보 → check 제약 → 400
    if (!data) throw notFound(MISSING);
    res.json({ member: data });
  });

  router.delete('/:id', requireAdmin, validate({ params: idParams }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId, memberId } = getHousehold(req);
    const { id } = validParams(req, idParams);
    if (id === memberId) {
      throw new AppError(400, 'CANNOT_REMOVE_SELF', '자기 자신은 여기서 삭제할 수 없어요. 계정 탈퇴를 이용해 주세요.');
    }
    const { data, error } = await supabase
      .from('household_members')
      .delete()
      .eq('household_id', householdId)
      .eq('id', id)
      .select('id');
    if (error) throw mapDbError(error);
    if (data.length === 0) throw notFound(MISSING);
    res.status(204).end();
  });

  return router;
}
