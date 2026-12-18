import { Router } from 'express';
import { getAuth } from '../middleware/auth.js';
import { loadHousehold } from '../middleware/household.js';
import { validate } from '../middleware/validate.js';
import { deleteMeBody } from '../schemas/admin.js';
import { type AdminService } from '../services/admin.js';
import { requireAdminService } from './adminGuard.js';

// GET /api/v1/me: 내 정보와 소속 가족. 가족이 없으면 household·member가 null이고,
// 프론트는 이때 가입 후 첫 화면(가족 만들기·초대 코드 입력)으로 안내해요.
export function meRouter(admin: AdminService) {
  const router = Router();

  router.get('/', async (req, res) => {
    const { supabase, userId, email } = getAuth(req);

    const { data: member, error } = await supabase
      .from('household_members')
      .select('id, household_id, display_name, color, role, households (id, name, timezone)')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;

    const household = member?.households as unknown as { id: string; name: string; timezone: string } | null;
    res.json({
      user: { id: userId, email },
      household: household ?? null,
      member: member
        ? { id: member.id, display_name: member.display_name, color: member.color, role: member.role }
        : null,
    });
  });

  // DELETE /api/v1/me: 계정 탈퇴 (TS §6.5)
  // ① 확인 문구 → ② 관리자면 관리자 이전(가장 먼저 합류한 부모) 또는 가족 삭제 → ③ 구성원 행 → ④ Auth 사용자
  // 응답 household: none(가족 없음) | left(보호자 탈퇴) | transferred(관리자 이전) | household_deleted(가족 삭제)
  router.delete('/', requireAdminService(admin), validate({ body: deleteMeBody }), loadHousehold, async (req, res) => {
    const { userId } = getAuth(req);
    const result = await admin.deleteAccount(userId, req.household ?? null);
    res.json({ deleted: true, household: result });
  });

  return router;
}
