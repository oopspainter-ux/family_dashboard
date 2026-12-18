// Supabase Auth 오류를 한국어 안내로 바꿔요. 오류 원문은 화면에 보여 주지 않아요 (TS §9).
interface AuthErrorLike {
  code?: string
  status?: number
  name?: string
  message?: string
}

export const LOGIN_FAILED_MESSAGE = '이메일 또는 비밀번호가 올바르지 않아요.'
const NETWORK_MESSAGE = '서버에 연결할 수 없어요. 인터넷 연결을 확인하고 다시 시도해 주세요.'
const TOO_MANY_MESSAGE = '요청이 너무 많아요. 잠시 뒤에 다시 시도해 주세요.'
const UNKNOWN_MESSAGE = '잠시 문제가 생겼어요. 다시 시도해 주세요.'

function isNetworkError(error: AuthErrorLike): boolean {
  return error.name === 'AuthRetryableFetchError' || error.status === 0 || error.name === 'TypeError'
}

// 로그인: 계정이 있는지 알 수 없게 같은 안내를 써요 (CL E-01, E-04).
export function loginErrorMessage(error: AuthErrorLike): string {
  if (isNetworkError(error)) return NETWORK_MESSAGE
  if (error.status === 429 || error.code === 'over_request_rate_limit') return TOO_MANY_MESSAGE
  if (error.status !== undefined && error.status >= 500) return UNKNOWN_MESSAGE
  return LOGIN_FAILED_MESSAGE
}

export function signupErrorMessage(error: AuthErrorLike): string {
  if (isNetworkError(error)) return NETWORK_MESSAGE
  switch (error.code) {
    case 'user_already_exists':
    case 'email_exists':
      return '이미 가입된 이메일이에요. 로그인해 주세요.'
    case 'weak_password':
      return '비밀번호가 규칙에 맞지 않아요. 8자 이상, 영문 대·소문자와 숫자를 모두 넣어 주세요.'
    case 'email_address_invalid':
    case 'validation_failed':
      return '이메일 주소를 확인해 주세요.'
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return TOO_MANY_MESSAGE
    case 'signup_disabled':
      return '지금은 가입할 수 없어요.'
  }
  if (error.status === 429) return TOO_MANY_MESSAGE
  return UNKNOWN_MESSAGE
}
