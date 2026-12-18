import { Router } from 'express';
import { mapDbError, notFound } from '../lib/dbErrors.js';
import { getAuth } from '../middleware/auth.js';
import { getHousehold, loadHousehold, requireHousehold } from '../middleware/household.js';
import { validate, validBody, validParams, validQuery } from '../middleware/validate.js';
import { mealList, mealParams, mealPut } from '../schemas/features.js';

const COLUMNS = 'id, household_id, date, dinner_menu, created_at';

// /api/v1/meals: 날짜별 저녁 메뉴 (가족당 하루 하나)
//   GET    /?from=&to=   목록
//   PUT    /:date        입력·수정 (없으면 만들고 있으면 바꿔요)
//   DELETE /:date        지우기
// PostgREST upsert는 household_id·date까지 UPDATE SET에 넣어서 컬럼 권한(42501)에 걸려요.
// 그래서 "수정 → 없으면 추가 → 동시에 추가됐으면 다시 수정" 순서로 처리해요.
export function mealsRouter() {
  const router = Router();
  router.use(loadHousehold, requireHousehold);

  router.get('/', validate({ query: mealList }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { from, to } = validQuery(req, mealList);
    let q = supabase.from('meals').select(COLUMNS).eq('household_id', householdId);
    if (from) q = q.gte('date', from);
    if (to) q = q.lte('date', to);
    const { data, error } = await q.order('date').limit(1000);
    if (error) throw mapDbError(error);
    res.json({ meals: data });
  });

  router.put('/:date', validate({ params: mealParams, body: mealPut }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { date } = validParams(req, mealParams);
    const { dinner_menu } = validBody(req, mealPut);

    const update = () =>
      supabase
        .from('meals')
        .update({ dinner_menu })
        .eq('household_id', householdId)
        .eq('date', date)
        .select(COLUMNS)
        .maybeSingle();

    const updated = await update();
    if (updated.error) throw mapDbError(updated.error);
    if (updated.data) return res.json({ meal: updated.data });

    const inserted = await supabase
      .from('meals')
      .insert({ household_id: householdId, date, dinner_menu })
      .select(COLUMNS)
      .single();
    if (!inserted.error) return res.status(201).json({ meal: inserted.data });
    if (inserted.error.code !== '23505') throw mapDbError(inserted.error);

    const retried = await update();
    if (retried.error) throw mapDbError(retried.error);
    if (!retried.data) throw notFound('저녁 메뉴를 저장하지 못했어요.');
    res.json({ meal: retried.data });
  });

  router.delete('/:date', validate({ params: mealParams }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { date } = validParams(req, mealParams);
    const { data, error } = await supabase
      .from('meals')
      .delete()
      .eq('household_id', householdId)
      .eq('date', date)
      .select('id');
    if (error) throw mapDbError(error);
    if (data.length === 0) throw notFound('그 날 저녁 메뉴가 없어요.');
    res.status(204).end();
  });

  return router;
}
