import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

// 테스트용 도우미: 로컬 Supabase에 테스트 사용자를 만들고 토큰을 받아요.
// 가입은 공개 키로 일반 가입 API를 부르고(이메일 확인 꺼짐 → 바로 세션),
// 만료 코드 만들기·정리는 로컬 DB에 직접 접속해요. secret 키는 쓰지 않아요.

export const TEST_EMAIL_DOMAIN = 'wu04.example.test';

export type TestUser = { id: string; email: string; token: string };

function assertLocal(url: string) {
  const host = new URL(url).hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error('테스트 도우미는 로컬 Supabase에서만 동작해요.');
  }
}

export async function createTestUser(label = 'user'): Promise<TestUser> {
  const url = process.env.SUPABASE_URL!;
  assertLocal(url);
  const client = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const email = `${label}-${randomUUID().slice(0, 8)}@${TEST_EMAIL_DOMAIN}`;
  // 정책(8자 이상, 대·소문자 + 숫자)을 만족하는 매번 새 무작위 비밀번호. 어디에도 저장하지 않아요.
  const password = `Aa1-${randomUUID()}`;
  const { data, error } = await client.auth.signUp({ email, password });
  if (error || !data.session || !data.user) {
    throw new Error(`테스트 사용자 가입 실패: ${error?.code ?? 'no session'}`);
  }
  return { id: data.user.id, email, token: data.session.access_token };
}

let pool: pg.Pool | undefined;
export function testDb(): pg.Pool {
  const url = process.env.TEST_DB_URL!;
  assertLocal(url);
  pool ??= new pg.Pool({ connectionString: url, max: 2 });
  return pool;
}

// 초대 코드를 만료 상태로 바꿔요 (가족의 아직 안 쓴 코드 전부).
export async function expireInvites(householdId: string) {
  await testDb().query(
    `update public.household_invites set expires_at = now() - interval '1 minute'
     where household_id = $1 and used_at is null`,
    [householdId],
  );
}

// 테스트가 만든 사용자와 그 사용자들의 가족을 지워요.
export async function cleanupUsers(users: TestUser[]) {
  if (users.length === 0) return;
  const ids = users.map((u) => u.id);
  const db = testDb();
  await db.query(
    `delete from public.households where id in (
       select household_id from public.household_members where user_id = any($1::uuid[]))`,
    [ids],
  );
  await db.query('delete from auth.users where id = any($1::uuid[])', [ids]);
}

export async function closeTestDb() {
  await pool?.end();
  pool = undefined;
}
