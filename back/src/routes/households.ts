import { Router } from 'express';
import { mapRpcError } from '../lib/rpcErrors.js';
import { getAuth } from '../middleware/auth.js';
import { validate, validBody } from '../middleware/validate.js';
import { createHouseholdBody, joinHouseholdBody } from '../schemas/households.js';

async function fetchHousehold(supabase: ReturnType<typeof getAuth>['supabase'], id: string) {
  const { data, error } = await supabase.from('households').select('id, name, timezone').eq('id', id).single();
  if (error) throw error;
  return data;
}

// POST /api/v1/households        가족 만들기 (create_household) → 만든 사람이 관리자
// POST /api/v1/households/join   초대 코드로 합류 (join_household) → 보호자(parent)
export function householdsRouter() {
  const router = Router();

  router.post('/', validate({ body: createHouseholdBody }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { name } = validBody(req, createHouseholdBody);

    const { data: householdId, error } = await supabase.rpc('create_household', { name });
    if (error) throw mapRpcError(error);

    res.status(201).json({ household: await fetchHousehold(supabase, householdId as string) });
  });

  router.post('/join', validate({ body: joinHouseholdBody }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { code } = validBody(req, joinHouseholdBody);

    const { data: householdId, error } = await supabase.rpc('join_household', { code });
    if (error) throw mapRpcError(error);

    res.json({ household: await fetchHousehold(supabase, householdId as string) });
  });

  return router;
}
