// 점검 대상 설정 읽기 (--target=local | prod)
//
// - local: `npx supabase status -o env --workdir DB`에서 Supabase 주소·공개 키·로컬 DB 주소를 읽어요.
//          secret 키는 읽지 않아요(CLAUDE.md: secret 키는 백엔드 services/admin에서만).
//          백엔드는 http://localhost:4000 (또는 --api=주소)에 떠 있어야 해요.
// - prod:  공개 값 3개를 환경 변수로 받아요. DB 직접 접속은 하지 않아요.
//          SECURITY_CHECK_SUPABASE_URL, SECURITY_CHECK_PUBLISHABLE_KEY, SECURITY_CHECK_API_URL

import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function parseArgs(argv) {
  const args = { target: undefined, api: undefined, report: undefined, emailDomain: undefined, help: false };
  for (const a of argv) {
    if (a === '--help' || a === '-h') args.help = true;
    else if (a.startsWith('--target=')) args.target = a.slice('--target='.length);
    else if (a.startsWith('--api=')) args.api = a.slice('--api='.length);
    else if (a.startsWith('--report=')) args.report = a.slice('--report='.length);
    else if (a.startsWith('--email-domain=')) args.emailDomain = a.slice('--email-domain='.length);
    else throw new Error(`알 수 없는 옵션이에요: ${a}`);
  }
  return args;
}

export const USAGE = `사용법: npm run check:security -- --target=local|prod [--api=백엔드주소] [--report=결과.md] [--email-domain=도메인]

  --target=local  로컬 Supabase(npm run db:start)와 로컬 백엔드(기본 http://localhost:4000)를 점검해요.
  --target=prod   운영을 점검해요. 공개 값 3개를 환경 변수로 넣어 주세요.
                  SECURITY_CHECK_SUPABASE_URL, SECURITY_CHECK_PUBLISHABLE_KEY, SECURITY_CHECK_API_URL
  --report=파일   결과 표를 마크다운 파일로도 저장해요.
  --email-domain  테스트 계정 이메일 도메인 (기본 security-check.example.test)

테스트 계정 3개와 테스트 가족 2개를 만들고, 점검이 끝나면 앱의 탈퇴 API로 모두 지워요.`;

function isLocalHost(url) {
  const host = new URL(url).hostname;
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
}

// 공개 키 자리에 secret(서비스 롤) 키가 들어오면 바로 멈춰요.
function assertPublishable(key) {
  if (!key) throw new Error('공개(publishable) 키가 없어요.');
  if (key.startsWith('sb_secret_')) throw new Error('secret 키는 쓰지 않아요. 공개(publishable) 키를 넣어 주세요.');
  if (key.startsWith('eyJ')) {
    try {
      const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString());
      if (payload.role !== 'anon') throw new Error('anon이 아닌 JWT 키는 쓰지 않아요. 공개 키를 넣어 주세요.');
    } catch (e) {
      if (e instanceof Error && e.message.includes('쓰지 않아요')) throw e;
      throw new Error('키 형식을 알 수 없어요. 공개(publishable) 키를 넣어 주세요.');
    }
  }
}

function readLocalStatus() {
  let output;
  try {
    output = execSync('npx supabase status -o env --workdir DB', {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    throw new Error('로컬 Supabase가 꺼져 있어요. `npm run db:start` 후 다시 실행해 주세요.');
  }
  const values = new Map();
  for (const line of output.split(/\r?\n/)) {
    const m = /^([A-Z_]+)="?([^"]*)"?$/.exec(line.trim());
    // SECRET_KEY·SERVICE_ROLE_KEY·JWT_SECRET 같은 값은 담지 않아요.
    if (m && ['API_URL', 'PUBLISHABLE_KEY', 'DB_URL'].includes(m[1])) values.set(m[1], m[2]);
  }
  return values;
}

export function loadConfig(args) {
  const emailDomain = args.emailDomain ?? 'security-check.example.test';
  if (args.target === 'local') {
    const status = readLocalStatus();
    const config = {
      target: 'local',
      supabaseUrl: status.get('API_URL'),
      publishableKey: status.get('PUBLISHABLE_KEY'),
      dbUrl: status.get('DB_URL'),
      apiUrl: (args.api ?? 'http://localhost:4000').replace(/\/+$/, ''),
      emailDomain,
    };
    if (!config.supabaseUrl || !config.publishableKey || !config.dbUrl) {
      throw new Error('`supabase status`에서 로컬 주소·공개 키를 읽지 못했어요.');
    }
    if (!isLocalHost(config.supabaseUrl) || !isLocalHost(config.dbUrl.replace(/^postgres(ql)?:/, 'http:'))) {
      throw new Error('--target=local은 로컬 Supabase에서만 실행해요.');
    }
    assertPublishable(config.publishableKey);
    return config;
  }

  if (args.target === 'prod') {
    const config = {
      target: 'prod',
      supabaseUrl: process.env.SECURITY_CHECK_SUPABASE_URL?.trim().replace(/\/+$/, ''),
      publishableKey: process.env.SECURITY_CHECK_PUBLISHABLE_KEY?.trim(),
      dbUrl: undefined, // 운영 DB에는 직접 접속하지 않아요.
      apiUrl: (args.api ?? process.env.SECURITY_CHECK_API_URL ?? '').trim().replace(/\/+$/, ''),
      emailDomain,
    };
    if (!config.supabaseUrl || !config.apiUrl) {
      throw new Error('SECURITY_CHECK_SUPABASE_URL, SECURITY_CHECK_API_URL 환경 변수를 넣어 주세요.');
    }
    for (const url of [config.supabaseUrl, config.apiUrl]) {
      if (new URL(url).protocol !== 'https:') throw new Error(`운영 주소는 https여야 해요: ${url}`);
    }
    assertPublishable(config.publishableKey);
    return config;
  }

  throw new Error('--target=local 또는 --target=prod를 넣어 주세요.');
}
