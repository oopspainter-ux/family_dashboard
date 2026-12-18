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
// 남은 사진 파일 정보(storage.objects)도 지워요. 로컬 DB라서 storage.protect_delete를 이 트랜잭션에서만 풀어요.
export async function cleanupUsers(users: TestUser[]) {
  if (users.length === 0) return;
  const ids = users.map((u) => u.id);
  const db = testDb();
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('storage.allow_delete_query', 'true', true)`);
    await client.query(
      `delete from storage.objects where bucket_id = 'family-photos' and split_part(name, '/', 1) in (
         select household_id::text from public.household_members where user_id = any($1::uuid[]))`,
      [ids],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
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

// 서명된 업로드 주소로 파일을 올려요 (프론트가 하는 것과 같은 방식, 공개 키만 사용).
export async function uploadToSignedUrl(path: string, token: string, body: Uint8Array, contentType: string) {
  const url = process.env.SUPABASE_URL!;
  assertLocal(url);
  const client = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return client.storage.from('family-photos').uploadToSignedUrl(path, token, body, { contentType });
}

// 사용자 토큰으로 Supabase API를 직접 부르는 클라이언트 (백엔드를 거치지 않는 공격 흉내)
export function directClient(user: TestUser) {
  const url = process.env.SUPABASE_URL!;
  assertLocal(url);
  return createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${user.token}` } },
  });
}
