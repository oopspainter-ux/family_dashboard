import { Router } from 'express';
import { AppError } from '../lib/errors.js';
import { mapDbError, notFound } from '../lib/dbErrors.js';
import { getAuth } from '../middleware/auth.js';
import { getHousehold, loadHousehold, requireHousehold } from '../middleware/household.js';
import { validate, validBody, validParams } from '../middleware/validate.js';
import { idParams } from '../schemas/common.js';
import { calendarFeedCreate } from '../schemas/external.js';
import { maskIcalUrl } from '../services/ical.js';

// /api/v1/calendar-feeds: 구글 캘린더 iCal 주소 등록·삭제 (TS §7·§8, PRD C-9)
//   GET    /      목록 (주소는 가림)
//   POST   /      등록 (구글 캘린더 주소만, 201)
//   DELETE /:id   삭제 (204)
// 가족 구성원 누구나 할 수 있어요(DB RLS와 같은 규칙).
// 응답에는 ical_url을 절대 넣지 않고 ical_url_masked만 넣어요 (CL S-53).

/** 가족당 등록할 수 있는 캘린더 수. 대시보드가 매번 모두 불러오므로 제한해요. */
export const MAX_FEEDS_PER_HOUSEHOLD = 10;

const SELECT = 'id, member_id, label, ical_url, last_fetched_at, last_error, created_at';

type FeedRow = {
  id: string;
  member_id: string;
  label: string;
  ical_url: string;
  last_fetched_at: string | null;
  last_error: string | null;
  created_at: string;
};

export function toPublicFeed({ ical_url, ...rest }: FeedRow) {
  return { ...rest, ical_url_masked: maskIcalUrl(ical_url) };
}

export function calendarFeedsRouter() {
  const router = Router();
  router.use(loadHousehold, requireHousehold);

  router.get('/', async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { data, error } = await supabase
      .from('calendar_feeds')
      .select(SELECT)
      .eq('household_id', householdId)
      .order('created_at')
      .limit(100);
    if (error) throw mapDbError(error);
    res.json({ feeds: (data as FeedRow[]).map(toPublicFeed) });
  });

  router.post('/', validate({ body: calendarFeedCreate }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const body = validBody(req, calendarFeedCreate);

    const { count, error: countError } = await supabase
      .from('calendar_feeds')
      .select('id', { count: 'exact', head: true })
      .eq('household_id', householdId);
    if (countError) throw mapDbError(countError);
    if ((count ?? 0) >= MAX_FEEDS_PER_HOUSEHOLD) {
      throw new AppError(409, 'LIMIT_REACHED', `캘린더는 가족당 ${MAX_FEEDS_PER_HOUSEHOLD}개까지 등록할 수 있어요.`);
    }

    const { data, error } = await supabase
      .from('calendar_feeds')
      .insert({ ...body, household_id: householdId })
      .select(SELECT)
      .single();
    if (error) throw mapDbError(error, { conflict: '이미 등록된 캘린더예요.' });
    res.status(201).json({ feed: toPublicFeed(data as FeedRow) });
  });

  router.delete('/:id', validate({ params: idParams }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { id } = validParams(req, idParams);
    const { data, error } = await supabase
      .from('calendar_feeds')
      .delete()
      .eq('household_id', householdId)
      .eq('id', id)
      .select('id');
    if (error) throw mapDbError(error);
    if (!data || data.length === 0) throw notFound('찾을 수 없는 캘린더예요.');
    res.status(204).end();
  });

  return router;
}
