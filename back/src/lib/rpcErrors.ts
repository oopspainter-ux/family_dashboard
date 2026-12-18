import type { PostgrestError } from '@supabase/supabase-js';
import { AppError } from './errors.js';

// WU-01 RPC(create_household, create_invite, join_household)의 오류 메시지를 HTTP 오류로 바꿔요.
// 목록에 없는 오류는 그대로 던져서 500(내부 오류)으로 처리해요. 원래 메시지는 응답에 넣지 않아요.
const RPC_ERRORS: Record<string, () => AppError> = {
  'not authenticated': () => new AppError(401, 'UNAUTHORIZED', '로그인이 필요해요.'),
  'invalid household name': () => new AppError(400, 'VALIDATION_ERROR', '가족 이름을 확인해 주세요.'),
  'already in a household': () => new AppError(409, 'ALREADY_IN_HOUSEHOLD', '이미 가족에 속해 있어요.'),
  'only household admin can create invites': () => new AppError(403, 'FORBIDDEN', '가족 관리자만 초대 코드를 만들 수 있어요.'),
  'invalid invite code': () => new AppError(400, 'INVITE_INVALID', '초대 코드가 올바르지 않아요.'),
  'invite code already used': () => new AppError(409, 'INVITE_USED', '이미 사용된 초대 코드예요.'),
  'invite code expired': () => new AppError(410, 'INVITE_EXPIRED', '만료된 초대 코드예요. 새 코드를 받아 주세요.'),
};

export function mapRpcError(error: PostgrestError): Error {
  const make = RPC_ERRORS[error.message];
  if (make) return make();
  const wrapped = new Error(`rpc failed (${error.code})`);
  wrapped.name = 'RpcError';
  return wrapped;
}
