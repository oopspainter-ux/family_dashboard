import { describe, expect, it } from 'vitest'
import { LOGIN_FAILED_MESSAGE, loginErrorMessage, signupErrorMessage } from './authErrors.ts'
import { loginPathFor, safeNextPath } from './redirect.ts'
import { failedPasswordRules, isValidEmail, normalizeEmail } from './validation.ts'

describe('safeNextPath (CL E-11)', () => {
  it('우리 사이트 안의 경로는 그대로', () => {
    expect(safeNextPath('/')).toBe('/')
    expect(safeNextPath('/manage/events?x=1#top')).toBe('/manage/events?x=1#top')
  })

  it.each([
    null,
    '',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    'javascript:alert(1)',
    '/\t/evil.example',
    'manage',
    '/login',
    '/signup?next=/',
  ])('외부 주소·이상한 값 %s 는 기본 경로로', (raw) => {
    expect(safeNextPath(raw)).toBe('/')
  })

  it('로그인 주소 만들기', () => {
    expect(loginPathFor('/')).toBe('/login')
    expect(loginPathFor('/manage/events')).toBe('/login?next=%2Fmanage%2Fevents')
    expect(loginPathFor('//evil.example')).toBe('/login')
  })
})

describe('비밀번호 규칙 (TS §5.2, CL E-06)', () => {
  it('7자, 숫자 없음, 대문자 없음을 각각 알려 줘요', () => {
    expect(failedPasswordRules('Abcde1z').map((r) => r.id)).toEqual(['length'])
    expect(failedPasswordRules('Abcdefgh').map((r) => r.id)).toEqual(['digit'])
    expect(failedPasswordRules('abcdefg1').map((r) => r.id)).toEqual(['upper'])
    expect(failedPasswordRules('ABCDEFG1').map((r) => r.id)).toEqual(['lower'])
    expect(failedPasswordRules('').map((r) => r.id)).toEqual(['length', 'lower', 'upper', 'digit'])
  })

  it('규칙을 모두 지키면 빈 목록', () => {
    expect(failedPasswordRules('Abcdefg1')).toEqual([])
  })
})

describe('이메일 (CL E-03, E-08)', () => {
  it('앞뒤 공백을 지우고 소문자로', () => {
    expect(normalizeEmail('  Parent@Example.COM ')).toBe('parent@example.com')
  })

  it('형식 검사', () => {
    expect(isValidEmail('parent@example.com')).toBe(true)
    expect(isValidEmail('parent')).toBe(false)
    expect(isValidEmail('parent@example')).toBe(false)
    expect(isValidEmail('a b@example.com')).toBe(false)
  })
})

describe('Auth 오류 안내', () => {
  it('없는 계정과 틀린 비밀번호는 같은 안내 (CL E-01, E-04)', () => {
    expect(loginErrorMessage({ status: 400, code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe(
      LOGIN_FAILED_MESSAGE,
    )
    expect(loginErrorMessage({ status: 400, code: 'user_not_found' })).toBe(LOGIN_FAILED_MESSAGE)
    expect(loginErrorMessage({ status: 400, code: 'email_not_confirmed' })).toBe(LOGIN_FAILED_MESSAGE)
  })

  it('연결 실패와 요청 과다는 따로 안내', () => {
    expect(loginErrorMessage({ name: 'AuthRetryableFetchError', status: 0 })).toContain('연결')
    expect(loginErrorMessage({ status: 429 })).toContain('너무 많')
  })

  it('가입 오류는 원문 대신 한국어로 (CL E-05)', () => {
    expect(signupErrorMessage({ status: 422, code: 'user_already_exists', message: 'User already registered' })).toBe(
      '이미 가입된 이메일이에요. 로그인해 주세요.',
    )
    expect(signupErrorMessage({ status: 422, code: 'weak_password' })).toContain('규칙')
    expect(signupErrorMessage({ status: 500, message: 'Database error saving new user' })).not.toContain('Database')
  })
})
