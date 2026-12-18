import { Router } from 'express';
import { getAuth } from '../middleware/auth.js';

// GET /api/v1/me: 내 정보와 소속 가족. 가족이 없으면 household·member가 null이고,
// 프론트는 이때 가입 후 첫 화면(가족 만들기·초대 코드 입력)으로 안내해요.
export function meRouter() {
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

  return router;
}
