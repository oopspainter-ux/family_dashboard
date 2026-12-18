import type { PostgrestError } from '@supabase/supabase-js';
import { AppError } from './errors.js';

// 테이블 직접 접근(PostgREST) 오류를 HTTP 오류로 바꿔요 (WU-02 인계 메모의 오류 코드).
// 목록에 없는 오류는 원래 메시지를 숨긴 채 500(내부 오류)으로 처리해요.
export function mapDbError(error: PostgrestError, messages: { conflict?: string; reference?: string } = {}): Error {
  switch (error.code) {
    case '23505': // 유일 제약: 같은 날 할 일 체크, 같은 교시, 같은 날 저녁 메뉴 등
      return new AppError(409, 'CONFLICT', messages.conflict ?? '이미 같은 항목이 있어요.');
    case '23503': // 복합 외래 키: 다른 가족의 구성원·템플릿을 가리킴
      return new AppError(400, 'INVALID_REFERENCE', messages.reference ?? '선택한 구성원을 찾을 수 없어요.');
    case '23514': // check 제약 (글자 수·값 범위·조합)
    case '23502': // not null
    case '22P02': // 형식이 맞지 않는 값
    case '22007':
    case '22008': // 날짜·시간 형식·범위
      return new AppError(400, 'VALIDATION_ERROR', '입력값을 확인해 주세요.');
    case '42501': // 권한(RLS·컬럼 권한)
      return new AppError(403, 'FORBIDDEN', '이 작업을 할 권한이 없어요.');
    default: {
      const wrapped = new Error(`db request failed (${error.code})`);
      wrapped.name = 'DbError';
      return wrapped;
    }
  }
}

export const notFound = (message = '찾을 수 없는 항목이에요.') => new AppError(404, 'NOT_FOUND', message);
