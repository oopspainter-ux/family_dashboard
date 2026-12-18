#!/usr/bin/env node
// 보안 자동 점검 (WU-15, 4_FINAL_CHECKLIST.md 3장의 🤖 항목)
// 실행: npm run check:security -- --target=local   (또는 --target=prod)
//
// 순서: 테스트 계정·가족 만들기 → 공격 시도 → 결과 표 → 테스트 데이터 정리(앱의 탈퇴 API)
// 운영에서 돌려도 이 스크립트가 만든 계정·가족만 만들고 지워요. secret 키는 쓰지 않아요.

import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { buildChecks } from './checks.mjs';
import { loadConfig, parseArgs, USAGE } from './config.mjs';
import { cleanupUsers, createFixtures } from './fixtures.mjs';
import { createHttp } from './http.mjs';

const MARK = { true: '✅', false: '❌', null: '➖' };

function table(results) {
  const lines = ['| ID | 확인 내용 | 결과 | 근거 |', '|---|---|---|---|'];
  for (const r of results) {
    const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    lines.push(`| ${r.id} | ${esc(r.title)} | ${MARK[String(r.pass)]} | ${esc(r.detail)} |`);
  }
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  const config = loadConfig(args);
  const http = createHttp(config);
  const db = config.dbUrl ? new pg.Pool({ connectionString: config.dbUrl, max: 2 }) : undefined;

  console.log(`보안 자동 점검: target=${config.target}`);
  console.log(`  Supabase ${config.supabaseUrl}`);
  console.log(`  백엔드   ${config.apiUrl}`);

  const health = await http.api('/health').catch(() => ({ status: 0 }));
  if (health.status !== 200) {
    console.error(`백엔드 /health 응답이 없어요 (${health.status}). 백엔드를 켠 뒤 다시 실행해 주세요.`);
    await db?.end();
    return 2;
  }

  const users = [];
  const ctx = { http, config, db, fx: undefined };
  const results = [];
  const started = Date.now();
  let leftovers = [];

  try {
    console.log('\n준비: 테스트 계정 3개, 가족 2개, 가족 A 데이터 만들기…');
    ctx.fx = await createFixtures(http, config, users);

    for (const check of buildChecks(ctx)) {
      if (check.localOnly && config.target !== 'local') {
        results.push({ id: check.id, title: check.title, pass: null, detail: `운영에서는 건너뜀: ${check.localOnly}` });
        continue;
      }
      process.stdout.write(`  ${check.id} ${check.title} … `);
      let result;
      try {
        result = await check.run();
      } catch (e) {
        result = { pass: false, detail: `점검 중 오류: ${e instanceof Error ? e.message : String(e)}` };
      }
      results.push({ id: check.id, title: check.title, ...result });
      console.log(MARK[String(result.pass)]);
    }
  } catch (e) {
    results.push({ id: '준비', title: '테스트 계정·가족 만들기', pass: false, detail: e instanceof Error ? e.message : String(e) });
  } finally {
    console.log('\n정리: 테스트 계정 탈퇴(앱 API)…');
    leftovers = await cleanupUsers(http, users);
    if (db) {
      // 로컬: 이 스크립트 도메인의 계정이 남았는지 확인하고, 남았으면 로컬 DB에서만 지워요.
      const { rows } = await db.query(`select count(*)::int as n from auth.users where email like $1`, [`%@${config.emailDomain}`]);
      if (rows[0].n > 0) {
        await db.query(
          `delete from public.households where id in (select household_id from public.household_members m
             join auth.users u on u.id = m.user_id where u.email like $1)`,
          [`%@${config.emailDomain}`],
        );
        await db.query(`delete from auth.users where email like $1`, [`%@${config.emailDomain}`]);
        leftovers.push(`로컬 DB에서 남은 계정 ${rows[0].n}개 추가 정리`);
      }
      await db.end();
    }
  }

  const cleanupOk = leftovers.every((l) => l.startsWith('로컬 DB에서'));
  results.push({
    id: '정리',
    title: '테스트 계정·가족 정리',
    pass: cleanupOk,
    detail: leftovers.length ? leftovers.join(', ') : `계정 ${users.length}개 탈퇴 API로 삭제`,
  });

  const output = table(results);
  console.log(`\n${output}\n`);
  const failed = results.filter((r) => r.pass === false);
  const skipped = results.filter((r) => r.pass === null);
  const summary = `결과: 통과 ${results.length - failed.length - skipped.length}, 실패 ${failed.length}, 건너뜀 ${skipped.length} (${Math.round((Date.now() - started) / 1000)}초)`;
  console.log(summary);
  if (!cleanupOk) {
    console.log('⚠ 남은 테스트 계정이 있어요. 이메일 도메인 @' + config.emailDomain + ' 계정을 Supabase에서 지워 주세요.');
  }

  if (args.report) {
    const when = new Date().toISOString();
    writeFileSync(args.report, `# 보안 자동 점검 결과 (${config.target}, ${when})\n\n${output}\n\n${summary}\n`, 'utf8');
    console.log(`결과 파일: ${args.report}`);
  }
  return failed.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(2);
  },
);
