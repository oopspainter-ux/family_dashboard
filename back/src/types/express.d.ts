import type { SupabaseClient } from '@supabase/supabase-js';

export type MemberRole = 'admin' | 'parent' | 'child';

export interface AuthContext {
  userId: string;
  email: string | null;
  supabase: SupabaseClient;
}

export interface HouseholdContext {
  householdId: string;
  memberId: string;
  role: MemberRole;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      /** loadHousehold 이후: 소속 가족이 없으면 null */
      household?: HouseholdContext | null;
    }
  }
}
