import { Router } from 'express';
import { mapRpcError } from '../lib/rpcErrors.js';
import { getAuth } from '../middleware/auth.js';
import { loadHousehold, requireAdmin } from '../middleware/household.js';
import { validate } from '../middleware/validate.js';
import { emptyBody } from '../schemas/households.js';

// POST /api/v1/invites: 초대 코드 발급 (관리자). 원래 코드는 이 응답에서 한 번만 보여 줘요.
// DB에는 해시만 저장되고, 코드는 48시간 뒤 만료·한 번만 사용 가능해요 (WU-01).
export function invitesRouter() {
  const router = Router();

  router.post('/', loadHousehold, requireAdmin, validate({ body: emptyBody }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { data: code, error } = await supabase.rpc('create_invite');
    if (error) throw mapRpcError(error);

    res.status(201).json({ code });
  });

  return router;
}
