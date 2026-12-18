// 백엔드 응답 모양 (WU-04 인계 메모). 필드 이름은 DB 컬럼 이름(snake_case) 그대로예요.
export interface Household {
  id: string
  name: string
  timezone: string
}

export interface Member {
  id: string
  display_name: string
  color: string
  role: 'admin' | 'parent' | 'child'
}

export interface Me {
  user: { id: string; email: string | null }
  household: Household | null
  member: Member | null
}
