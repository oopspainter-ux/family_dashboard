import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { log } from '../lib/logger.js';
import { PHOTO_BUCKET } from '../schemas/photos.js';
import type { HouseholdContext } from '../types/express.js';

// 계정 탈퇴·가족 삭제 (TS §6.5).
// ⚠ Supabase secret 키를 쓰는 **유일한 모듈**이에요 (CLAUDE.md, CL S-106).
//   - secret 키는 환경 변수 SUPABASE_SECRET_KEY에서 여기서만 읽어요. config.ts·다른 모듈은 읽지 않아요.
//   - 호출하는 라우터가 사용자 인증·권한·확인 문구 검사를 모두 끝낸 뒤에만 불러요.
//   - 모든 단계는 다시 실행해도 같은 결과가 나와요(이미 지워진 것은 건너뜀).

export type LeaveResult = 'none' | 'left' | 'transferred' | 'household_deleted';

export interface AdminService {
  /** secret 키가 설정돼 있는지 */
  readonly available: boolean;
  /** 가족 삭제: Storage의 {household_id}/ 파일 전부 → 가족 행(나머지는 cascade) */
  deleteHousehold(householdId: string): Promise<void>;
  /** 계정 탈퇴: (관리자면) 관리자 이전 또는 가족 삭제 → 구성원 행 → Auth 사용자 */
  deleteAccount(userId: string, membership: HouseholdContext | null): Promise<LeaveResult>;
}

export class AdminUnavailableError extends Error {
  constructor() {
    super('admin service is not configured');
    this.name = 'AdminUnavailableError';
  }
}

// 외부로 나가는 오류에는 원래 메시지를 담지 않아요 (이름·코드만).
function fail(step: string, error: { code?: string; name?: string; status?: number } | null | undefined): Error {
  const code = error?.code ?? error?.status ?? error?.name ?? 'unknown';
  const wrapped = new Error(`admin ${step} failed (${code})`);
  wrapped.name = 'AdminError';
  return wrapped;
}

const LIST_PAGE = 1000;
const MAX_ROUNDS = 20; // 200장 제한이라 한두 번이면 끝나요. 무한 반복만 막아요.

async function listFolder(client: SupabaseClient, householdId: string): Promise<string[]> {
  const { data, error } = await client.storage.from(PHOTO_BUCKET).list(householdId, { limit: LIST_PAGE });
  if (error) throw fail('storage list', error);
  // 하위 폴더(id 없음)는 만들 수 없지만, 혹시 있으면 건너뛰어요.
  return (data ?? []).filter((o) => o.id).map((o) => `${householdId}/${o.name}`);
}

export function createAdminService(supabaseUrl: string, secretKey = process.env.SUPABASE_SECRET_KEY?.trim()): AdminService {
  let client: SupabaseClient | undefined;
  const admin = () => {
    if (!secretKey) throw new AdminUnavailableError();
    client ??= createClient(supabaseUrl, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    return client;
  };

  async function deleteHousehold(householdId: string) {
    const db = admin();

    // ① Storage 파일 모두 삭제 (SQL로는 못 지워요: storage.protect_delete)
    let remaining: string[] = [];
    for (let round = 0; round < MAX_ROUNDS; round++) {
      remaining = await listFolder(db, householdId);
      if (remaining.length === 0) break;
      const { error } = await db.storage.from(PHOTO_BUCKET).remove(remaining);
      if (error) throw fail('storage remove', error);
    }
    remaining = await listFolder(db, householdId);
    if (remaining.length > 0) {
      // 파일이 남았는데 가족 행을 지우면 다시 지울 방법이 없어져요 → 멈추고 다시 시도하게 해요.
      log('error', 'household delete: storage files remain', { householdId, remaining: remaining.length });
      throw fail('storage cleanup', { code: 'FILES_REMAIN' });
    }

    // ② 가족 행 삭제 → 구성원·초대·기능 데이터·photos 행은 on delete cascade
    const { error } = await db.from('households').delete().eq('id', householdId);
    if (error) throw fail('household delete', error);
    log('info', 'household deleted', { householdId });
  }

  async function deleteAccount(userId: string, membership: HouseholdContext | null): Promise<LeaveResult> {
    const db = admin();
    let result: LeaveResult = membership ? 'left' : 'none';

    if (membership?.role === 'admin') {
      // 남는 계정 구성원 중 관리자가 이미 있으면(이전 시도에서 넘김) 그대로, 없으면 가장 먼저 합류한 부모에게 넘겨요.
      const { data: others, error } = await db
        .from('household_members')
        .select('id, role, created_at')
        .eq('household_id', membership.householdId)
        .in('role', ['admin', 'parent'])
        .neq('user_id', userId)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });
      if (error) throw fail('member lookup', error);

      if (!others || others.length === 0) {
        await deleteHousehold(membership.householdId);
        result = 'household_deleted';
      } else {
        if (!others.some((m) => m.role === 'admin')) {
          const { error: promoteError } = await db
            .from('household_members')
            .update({ role: 'admin' })
            .eq('id', others[0].id)
            .eq('household_id', membership.householdId);
          if (promoteError) throw fail('admin transfer', promoteError);
          log('info', 'admin transferred', { householdId: membership.householdId, to: others[0].id });
        }
        result = 'transferred';
      }
    }

    // ③ 구성원 행 삭제. 메모 작성자·사진 올린 사람·할 일 체크한 사람은 null(화면에서 "탈퇴한 구성원")
    const { error: memberError } = await db.from('household_members').delete().eq('user_id', userId);
    if (memberError) throw fail('member delete', memberError);

    // ④ Auth 사용자 삭제 (이미 없으면 성공으로 봐요)
    const { error: authError } = await db.auth.admin.deleteUser(userId);
    if (authError && authError.status !== 404) throw fail('auth user delete', authError);
    log('info', 'account deleted', { result });
    return result;
  }

  return {
    get available() {
      return Boolean(secretKey);
    },
    deleteHousehold,
    deleteAccount,
  };
}
