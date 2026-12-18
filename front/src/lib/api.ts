import { env } from './env.ts'
import { supabase } from './supabase.ts'

// 백엔드 API 호출 도우미 (TS §5.1 3번).
// - 로그인 세션의 액세스 토큰을 Authorization 헤더에 자동으로 붙여요.
// - 401이면 이 기기의 세션을 지워요. 그러면 보호 라우트가 로그인 화면으로 보내요 (CL E-13, E-25).
// - 오류는 백엔드 형식 { error: { code, message } }을 ApiError로 바꿔요.

/** 입력 검증 오류(400 VALIDATION_ERROR)에서 어떤 칸이 틀렸는지 (예: { path: 'title', message: '...' }) */
export interface FieldIssue {
  path: string
  message: string
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: FieldIssue[]

  constructor(status: number, code: string, message: string, details: FieldIssue[] = []) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

function toIssues(value: unknown): FieldIssue[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const { path, message } = (item ?? {}) as { path?: unknown; message?: unknown }
    return typeof path === 'string' && typeof message === 'string' ? [{ path, message }] : []
  })
}

const NETWORK_MESSAGE = '서버에 연결할 수 없어요. 잠시 뒤에 다시 시도해 주세요.'
const UNKNOWN_MESSAGE = '잠시 문제가 생겼어요. 다시 시도해 주세요.'

async function handleUnauthorized() {
  // 서버에서 이미 무효가 된 토큰이라 이 기기의 세션만 지워요.
  await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) {
    await handleUnauthorized()
    throw new ApiError(401, 'UNAUTHORIZED', '로그인이 필요해요.')
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  let response: Response
  try {
    response = await fetch(`${env.apiBaseUrl}/api/v1${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
      credentials: 'omit',
      // 가족 데이터가 브라우저 캐시에 남지 않게 해요.
      cache: 'no-store',
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError(0, 'NETWORK_ERROR', NETWORK_MESSAGE)
  }

  if (response.status === 401) {
    await handleUnauthorized()
    throw new ApiError(401, 'UNAUTHORIZED', '로그인이 필요해요.')
  }

  if (response.status === 204) return undefined as T

  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const err = (payload as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error
    const code = typeof err?.code === 'string' ? err.code : 'UNKNOWN_ERROR'
    const message = typeof err?.message === 'string' && response.status < 500 ? err.message : UNKNOWN_MESSAGE
    throw new ApiError(response.status, code, message, response.status < 500 ? toIssues(err?.details) : [])
  }
  return payload as T
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return UNKNOWN_MESSAGE
}

/**
 * 관리 화면용 오류 안내: 서버가 알려 준 칸별 이유를 사람이 읽을 수 있게 붙여요.
 * 예) "입력값을 확인해 주세요. 일정 제목은(는) 100자까지예요."
 * labels로 칸 이름을 주면 영어 메시지(zod 기본 문구) 대신 "칸 이름을 확인해 주세요."로 바꿔요.
 */
export function describeError(error: unknown, labels: Record<string, string> = {}): string {
  if (!(error instanceof ApiError)) return UNKNOWN_MESSAGE
  if (error.details.length === 0) return error.message
  const reasons = [
    ...new Set(
      error.details.map((issue) => {
        const korean = /[가-힣]/.test(issue.message)
        if (korean) return issue.message
        const label = labels[issue.path] ?? labels[issue.path.split('.')[0]]
        return label ? `${label}을(를) 확인해 주세요.` : '입력한 값을 확인해 주세요.'
      }),
    ),
  ]
  return `${error.message} ${reasons.join(' ')}`
}
