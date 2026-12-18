import { execSync } from 'node:child_process';
import path from 'node:path';
import type { TestProject } from 'vitest/node';

// 로컬 Supabase 주소·공개 키·DB 주소를 `supabase status`에서 읽어 테스트에 넘겨요.
// back/.env 에 값이 없어도 테스트가 돌게 하려는 것이고, 값은 출력하지 않아요.
// secret 키는 테스트할 앱(services/admin: 탈퇴·가족 삭제)에만 넘겨요. 테스트 도우미는 공개 키 + 로컬 DB 접속만 써요.
export default function setup(project: TestProject) {
  const root = path.resolve(import.meta.dirname, '..', '..');
  let output: string;
  try {
    output = execSync('npx supabase status -o env --workdir DB', {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    throw new Error('로컬 Supabase가 꺼져 있어요. 루트에서 `npm run db:start` 후 다시 실행해 주세요.');
  }

  const values = new Map<string, string>();
  for (const line of output.split(/\r?\n/)) {
    const m = /^([A-Z_]+)="?([^"]*)"?$/.exec(line.trim());
    if (m) values.set(m[1], m[2]);
  }
  const apiUrl = values.get('API_URL');
  const publishableKey = values.get('PUBLISHABLE_KEY');
  const dbUrl = values.get('DB_URL');
  const secretKey = values.get('SECRET_KEY');
  if (!apiUrl || !publishableKey || !dbUrl || !secretKey) {
    throw new Error('`supabase status`에서 API_URL·PUBLISHABLE_KEY·DB_URL·SECRET_KEY를 읽지 못했어요.');
  }

  project.provide('supabaseEnv', { apiUrl, publishableKey, dbUrl, secretKey });
}

declare module 'vitest' {
  export interface ProvidedContext {
    supabaseEnv: { apiUrl: string; publishableKey: string; dbUrl: string; secretKey: string };
  }
}
