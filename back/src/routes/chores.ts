import type { SupabaseClient } from '@supabase/supabase-js';
import { mapDbError, notFound } from '../lib/dbErrors.js';
import { getAuth } from '../middleware/auth.js';
import { getHousehold } from '../middleware/household.js';
import { validate, validParams, validQuery } from '../middleware/validate.js';
import { idParams } from '../schemas/common.js';
import { choreCompleteQuery, choreCreate, choreList, choreUpdate } from '../schemas/features.js';
import { crudRouter } from './crud.js';

const COMPLETION_COLUMNS = 'id, template_id, member_id, date, points, completed_by, created_at';
const PAGE = 1000; // PostgREST max_rows와 같아요

// 구성원의 누적 포인트 = chore_completions.points 합계 (TS §6).
// PostgREST 집계 함수는 꺼져 있어서, 포인트 컬럼만 쪽 단위로 읽어 더해요.
export async function totalPoints(supabase: SupabaseClient, householdId: string, memberId: string) {
  let total = 0;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('chore_completions')
      .select('points')
      .eq('household_id', householdId)
      .eq('member_id', memberId)
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw mapDbError(error);
    for (const row of data) total += row.points as number;
    if (data.length < PAGE) return total;
  }
}

async function findTemplate(supabase: SupabaseClient, householdId: string, id: string) {
  const { data, error } = await supabase
    .from('chore_templates')
    .select('id, member_id')
    .eq('household_id', householdId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw mapDbError(error);
  if (!data) throw notFound('할 일을 찾을 수 없어요.');
  return data as { id: string; member_id: string };
}

// /api/v1/chores: 할 일 템플릿 CRUD + 체크·취소
//   POST   /:id/complete?date=YYYY-MM-DD   체크 (포인트 적립, 같은 날 두 번은 409)
//   DELETE /:id/complete?date=YYYY-MM-DD   취소 (포인트 회수)
// 완료 기록의 member_id·points·completed_by는 DB 트리거가 템플릿·로그인 사용자로 채워요.
export function choresRouter() {
  return crudRouter(
    {
      table: 'chore_templates',
      columns: 'id, household_id, member_id, title, points, weekdays, active, created_at',
      names: { one: 'chore', many: 'chores' },
      createBody: choreCreate,
      updateBody: choreUpdate,
      listQuery: choreList,
      applyListQuery: (q, { member_id, active }) => {
        if (member_id) q = q.eq('member_id', member_id);
        if (active !== undefined) q = q.eq('active', active);
        return q;
      },
      order: [{ column: 'created_at' }, { column: 'id' }],
      messages: { notFound: '할 일을 찾을 수 없어요.' },
    },
    (router) => {
      const params = validate({ params: idParams, query: choreCompleteQuery });

      router.post('/:id/complete', params, async (req, res) => {
        const { supabase } = getAuth(req);
        const { householdId } = getHousehold(req);
        const { id } = validParams(req, idParams);
        const { date } = validQuery(req, choreCompleteQuery);
        const template = await findTemplate(supabase, householdId, id);

        const { data, error } = await supabase
          .from('chore_completions')
          .insert({ household_id: householdId, template_id: id, date })
          .select(COMPLETION_COLUMNS)
          .single();
        if (error) {
          throw mapDbError(error, { conflict: '이 날은 이미 체크했어요.', reference: '할 일을 찾을 수 없어요.' });
        }

        res.status(201).json({
          completion: data,
          total_points: await totalPoints(supabase, householdId, template.member_id),
        });
      });

      router.delete('/:id/complete', params, async (req, res) => {
        const { supabase } = getAuth(req);
        const { householdId } = getHousehold(req);
        const { id } = validParams(req, idParams);
        const { date } = validQuery(req, choreCompleteQuery);
        const template = await findTemplate(supabase, householdId, id);

        const { data, error } = await supabase
          .from('chore_completions')
          .delete()
          .eq('household_id', householdId)
          .eq('template_id', id)
          .eq('date', date)
          .select('id');
        if (error) throw mapDbError(error);
        if (data.length === 0) throw notFound('이 날 체크한 기록이 없어요.');

        res.json({
          member_id: template.member_id,
          total_points: await totalPoints(supabase, householdId, template.member_id),
        });
      });
    },
  );
}
