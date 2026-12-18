import type { Request, RequestHandler } from 'express';
import { AppError, forbidden } from '../lib/errors.js';
import type { HouseholdContext, MemberRole } from '../types/express.js';
import { getAuth } from './auth.js';

// 가족 확인 미들웨어: 내 구성원 행(가족 id, 역할)을 찾아 req.household에 붙여요.
// 사용자는 가족 하나에만 속해요 (TS §5.3, DB의 user_id 유일 제약). 없으면 null.
export const loadHousehold: RequestHandler = async (req, _res, next) => {
  const { supabase, userId } = getAuth(req);
  const { data, error } = await supabase
    .from('household_members')
    .select('id, household_id, role')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) return next(error);

  req.household = data
    ? { householdId: data.household_id as string, memberId: data.id as string, role: data.role as MemberRole }
    : null;
  next();
};

// 가족이 있어야 하는 API 앞에 붙여요. loadHousehold가 먼저 실행돼 있어야 해요.
export const requireHousehold: RequestHandler = (req, _res, next) => {
  if (!req.household) {
    return next(new AppError(403, 'NO_HOUSEHOLD', '먼저 가족을 만들거나 초대 코드로 합류해 주세요.'));
  }
  next();
};

export function requireRole(...roles: MemberRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.household) return next(new AppError(403, 'NO_HOUSEHOLD', '먼저 가족을 만들거나 초대 코드로 합류해 주세요.'));
    if (!roles.includes(req.household.role)) return next(forbidden('가족 관리자만 할 수 있어요.'));
    next();
  };
}

export const requireAdmin = requireRole('admin');

export function getHousehold(req: Request): HouseholdContext {
  if (!req.household) throw new Error('requireHousehold must run before this handler');
  return req.household;
}
