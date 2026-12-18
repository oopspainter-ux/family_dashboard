import type { SupabaseClient } from '@supabase/supabase-js';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { mapDbError, notFound } from '../lib/dbErrors.js';
import { getAuth } from '../middleware/auth.js';
import { getHousehold, loadHousehold, requireHousehold } from '../middleware/household.js';
import { validate, validBody, validParams, validQuery } from '../middleware/validate.js';
import { idParams } from '../schemas/common.js';

export type SelectQuery = ReturnType<ReturnType<SupabaseClient['from']>['select']>;

export interface CrudOptions<Q extends z.ZodType = z.ZodType> {
  /** DB 테이블 이름 */
  table: string;
  /** 응답에 넣을 컬럼 */
  columns: string;
  /** 응답 키 이름: 목록은 many, 하나는 one (예: { events: [...] }, { event: {...} }) */
  names: { one: string; many: string };
  createBody: z.ZodType;
  updateBody: z.ZodType;
  /** 목록 조회 조건 (선택) */
  listQuery?: Q;
  applyListQuery?: (query: SelectQuery, input: z.infer<Q>) => SelectQuery;
  order: { column: string; ascending?: boolean }[];
  /** 한 번에 돌려줄 최대 개수 */
  limit?: number;
  messages?: { notFound?: string; conflict?: string; reference?: string };
}

// 공통 CRUD 라우터 (가족 데이터 테이블용).
//   GET /        목록        GET /:id     하나
//   POST /       추가(201)   PATCH /:id   수정     DELETE /:id  삭제(204)
// - 모든 요청은 사용자 토큰 클라이언트로 DB를 불러요 → RLS가 사용자 기준으로 걸려요.
// - household_id는 본문으로 받지 않고(zod strictObject) 서버가 로그인한 사용자의 가족으로 채워요.
// - 다른 가족 행은 RLS 때문에 보이지 않아요 → 404. 쿼리에도 household_id 조건을 함께 걸어요.
export function crudRouter<Q extends z.ZodType>(opts: CrudOptions<Q>, extend?: (router: Router) => void) {
  const router = Router();
  router.use(loadHousehold, requireHousehold);
  // 템플릿 체크처럼 /:id 아래 추가 경로가 필요하면 기본 경로보다 먼저 붙여요.
  extend?.(router);

  const { table, columns, names, messages = {} } = opts;
  const dbError = (err: Parameters<typeof mapDbError>[0]) =>
    mapDbError(err, { conflict: messages.conflict, reference: messages.reference });
  const missing = () => notFound(messages.notFound);
  const listQuery = opts.listQuery ?? z.strictObject({});

  const list: RequestHandler = async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    // 컬럼 목록이 실행 중에 정해지는 문자열이라 타입 추론 대신 공통 타입으로 맞춰요.
    let query = supabase.from(table).select(columns).eq('household_id', householdId) as unknown as SelectQuery;
    if (opts.applyListQuery) query = opts.applyListQuery(query, validQuery(req, listQuery) as z.infer<Q>);
    for (const o of opts.order) query = query.order(o.column, { ascending: o.ascending ?? true });
    const { data, error } = await query.limit(opts.limit ?? 1000);
    if (error) throw dbError(error);
    res.json({ [names.many]: data });
  };

  router.get('/', validate({ query: listQuery }), list);

  router.get('/:id', validate({ params: idParams }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { id } = validParams(req, idParams);
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .eq('household_id', householdId)
      .eq('id', id)
      .maybeSingle();
    if (error) throw dbError(error);
    if (!data) throw missing();
    res.json({ [names.one]: data });
  });

  router.post('/', validate({ body: opts.createBody }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const body = validBody(req, opts.createBody) as Record<string, unknown>;
    const { data, error } = await supabase
      .from(table)
      .insert({ ...body, household_id: householdId })
      .select(columns)
      .single();
    if (error) throw dbError(error);
    res.status(201).json({ [names.one]: data });
  });

  router.patch('/:id', validate({ params: idParams, body: opts.updateBody }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { id } = validParams(req, idParams);
    const body = validBody(req, opts.updateBody) as Record<string, unknown>;
    const { data, error } = await supabase
      .from(table)
      .update(body)
      .eq('household_id', householdId)
      .eq('id', id)
      .select(columns)
      .maybeSingle();
    if (error) throw dbError(error);
    if (!data) throw missing();
    res.json({ [names.one]: data });
  });

  router.delete('/:id', validate({ params: idParams }), async (req, res) => {
    const { supabase } = getAuth(req);
    const { householdId } = getHousehold(req);
    const { id } = validParams(req, idParams);
    const { data, error } = await supabase
      .from(table)
      .delete()
      .eq('household_id', householdId)
      .eq('id', id)
      .select('id');
    if (error) throw dbError(error);
    if (!data || data.length === 0) throw missing();
    res.status(204).end();
  });

  return router;
}
