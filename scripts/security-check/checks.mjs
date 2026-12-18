// 4_FINAL_CHECKLIST.md 3장의 🤖 항목 (+ 같은 계정으로 바로 확인할 수 있는 몇 가지)
// 각 점검은 "공격이 막히는지" + "막힌 뒤 원래 데이터가 그대로인지"를 함께 봐요.
// 근거(detail)에는 상태 코드·개수만 적고 토큰·본문·비밀 값은 적지 않아요.

import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { ROOT } from './config.mjs';
import { ALL_TABLES, FEATURE_TABLES, LEAVE_CONFIRM, PNG, seoulDate } from './fixtures.mjs';
import { noRows, ok2xx, shortStatus } from './http.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 실패 목록을 모아 두었다가 한 줄 근거로 만들어요. */
class Tally {
  constructor() {
    this.total = 0;
    this.failures = [];
  }
  check(cond, label) {
    this.total += 1;
    if (!cond) this.failures.push(label);
    return cond;
  }
  get pass() {
    return this.failures.length === 0;
  }
  detail(okText) {
    return this.pass ? `${okText} (${this.total}건 확인)` : `실패 ${this.failures.length}/${this.total}: ${this.failures.slice(0, 6).join(', ')}`;
  }
}

// ---------------------------------------------------------------------------
// 테이블별 "올바른 모양"의 추가·수정 본문. 막힌 이유가 형식 오류가 아니라 권한이라는 걸 보이려고
// 같은 본문을 가족 A 관리자(A1)가 넣으면 성공하는지(대조군)도 함께 봐요.
// ---------------------------------------------------------------------------
function insertBodies(fx) {
  const A = fx.householdA;
  const start = new Date(Date.now() + 2 * 86_400_000).toISOString();
  return {
    events: { household_id: A, title: 'x', starts_at: start, ends_at: start },
    calendar_feeds: {
      household_id: A,
      member_id: fx.memberA1,
      label: 'x',
      ical_url: `https://calendar.google.com/calendar/ical/sc-${randomUUID().slice(0, 8)}/public/basic.ics`,
    },
    timetable_entries: { household_id: A, member_id: fx.childA, weekday: 2, period: 9, subject: 'x' },
    supplies: { household_id: A, member_id: fx.childA, weekday: 2, item: 'x' },
    academy_schedules: { household_id: A, member_id: fx.childA, name: 'x', weekday: 2, start_time: '17:00', end_time: '18:00' },
    chore_templates: { household_id: A, member_id: fx.childA, title: 'x' },
    chore_completions: { household_id: A, template_id: fx.choreA, date: seoulDate(-1) },
    meals: { household_id: A, date: seoulDate(1), dinner_menu: 'x' },
    list_items: { household_id: A, list_type: 'todo', title: 'x' },
    memos: { household_id: A, content: 'x' },
    anniversaries: { household_id: A, title: 'x', date: '2021-01-01' },
    photos: { household_id: A, storage_path: `${A}/${randomUUID()}.jpg`, width: 1, height: 1, size_bytes: 1 },
    household_members: { household_id: A, display_name: 'x', role: 'child' },
  };
}

const UPDATE_BODIES = {
  households: { name: 'hacked' },
  household_members: { display_name: 'hacked' },
  household_invites: { expires_at: '2099-01-01T00:00:00Z' },
  events: { title: 'hacked' },
  calendar_feeds: { label: 'hacked' },
  timetable_entries: { subject: 'hacked' },
  supplies: { item: 'hacked' },
  academy_schedules: { name: 'hacked' },
  chore_templates: { title: 'hacked' },
  chore_completions: { date: '2000-01-01' },
  meals: { dinner_menu: 'hacked' },
  list_items: { title: 'hacked' },
  memos: { content: 'hacked' },
  anniversaries: { title: 'hacked' },
  photos: { width: 9 },
};

// 백엔드 리소스 경로 ↔ 테이블, 수정 본문
const API_RESOURCES = [
  ['/events', 'events', { title: 'hacked' }],
  ['/timetable', 'timetable_entries', { subject: 'hacked' }],
  ['/supplies', 'supplies', { item: 'hacked' }],
  ['/academies', 'academy_schedules', { name: 'hacked' }],
  ['/chores', 'chore_templates', { title: 'hacked' }],
  ['/lists', 'list_items', { title: 'hacked' }],
  ['/memos', 'memos', { content: 'hacked' }],
  ['/anniversaries', 'anniversaries', { title: 'hacked' }],
  ['/members', 'household_members', { display_name: 'hacked' }],
];

const prefer = { Prefer: 'return=representation' };

/** 가족 A의 행이 A1 기준으로 그대로 있는지 (개수, 'hacked' 없음) */
async function snapshotA(http, fx) {
  const snap = {};
  for (const table of ALL_TABLES) {
    if (table === 'household_invites') continue; // 정책이 없어 아무도 못 읽음
    const filter = table === 'households' ? `id=eq.${fx.householdA}` : `household_id=eq.${fx.householdA}`;
    const res = await http.rest(`${table}?select=*&${filter}`, { token: fx.A1.token });
    snap[table] = Array.isArray(res.json) ? JSON.stringify(res.json) : `status ${res.status}`;
  }
  return snap;
}

function sameSnapshot(before, after, t, label) {
  for (const table of Object.keys(before)) {
    t.check(before[table] === after[table], `${label}: ${table} 데이터가 바뀜`);
  }
}

// ===========================================================================
// 점검 목록
// ===========================================================================

export function buildChecks(ctx) {
  const { http, config, db } = ctx;
  const local = config.target === 'local';
  const api = (user, path, opts = {}) => http.api(`/api/v1${path}`, { token: user?.token, ...opts });

  return [
    // ----------------------------------------------------------------- 3.1 인증
    {
      id: 'S-01',
      title: '약한 비밀번호 가입을 Auth 서버가 거부',
      async run() {
        const t = new Tally();
        for (const pw of ['abcdefg1', 'abcdefgh1', 'ABCDEFGH1', 'Abcdefgh']) {
          const res = await http.auth('signup', {
            method: 'POST',
            body: { email: `sc-weak-${randomUUID().slice(0, 8)}@${config.emailDomain}`, password: pw },
          });
          t.check(!ok2xx(res.status) && res.json?.error_code === 'weak_password', `${pw.length}자 규칙 위반 → ${res.status}`);
        }
        return { pass: t.pass, detail: t.detail('규칙 위반 비밀번호 모두 weak_password') };
      },
    },
    {
      id: 'S-02',
      title: '로그인 오류가 계정 존재 여부를 알려 주지 않음',
      async run() {
        const login = (email) =>
          http.auth('token?grant_type=password', { method: 'POST', body: { email, password: 'Wrong-Passw0rd' } });
        const missing = await login(`sc-missing-${randomUUID().slice(0, 8)}@${config.emailDomain}`);
        const wrong = await login(ctx.fx.B1.email);
        const pass = missing.status === wrong.status && missing.json?.error_code === wrong.json?.error_code && !ok2xx(wrong.status);
        return { pass, detail: `없는 이메일 ${missing.status} ${missing.json?.error_code} / 틀린 비밀번호 ${wrong.status} ${wrong.json?.error_code}` };
      },
    },

    // ----------------------------------------------------------------- 3.2 접근 제어
    {
      id: 'S-10',
      title: 'public 스키마 모든 테이블에 RLS',
      localOnly: 'Supabase MCP execute_sql 또는 get_advisors로 확인',
      async run() {
        const { rows } = await db.query(
          `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p')`,
        );
        const off = rows.filter((r) => !r.relrowsecurity).map((r) => r.relname);
        return { pass: rows.length > 0 && off.length === 0, detail: off.length ? `RLS 꺼짐: ${off.join(', ')}` : `테이블 ${rows.length}개 모두 켜짐` };
      },
    },
    {
      id: 'S-12',
      title: '로그인 안 한 사용자(anon)는 아무것도 못 읽고 못 씀',
      async run() {
        const t = new Tally();
        for (const table of ALL_TABLES) {
          const res = await http.rest(`${table}?select=*&limit=5`);
          t.check(noRows(res), `${table} 읽기 ${res.status}`);
        }
        const ins = await http.rest('memos', { method: 'POST', body: { household_id: ctx.fx.householdA, content: 'anon' }, headers: prefer });
        t.check(!ok2xx(ins.status), `memos 쓰기 ${ins.status}`);
        return { pass: t.pass, detail: t.detail(`${ALL_TABLES.length}개 테이블 빈 결과 또는 거부, 쓰기 거부`) };
      },
    },
    {
      id: 'S-13',
      title: '다른 가족 데이터 조회 불가 (Supabase 직접)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        for (const table of ALL_TABLES) {
          const filter = table === 'households' ? `id=eq.${fx.householdA}` : `household_id=eq.${fx.householdA}`;
          const res = await http.rest(`${table}?select=*&${filter}`, { token: fx.B1.token });
          t.check(noRows(res), `${table} ${Array.isArray(res.json) ? res.json.length : res.status}건`);
          // 조건 없이 읽어도 A 가족 행이 섞이지 않아요.
          const all = await http.rest(`${table}?select=*&limit=1000`, { token: fx.B1.token });
          const leaked = Array.isArray(all.json)
            ? all.json.filter((r) => r.household_id === fx.householdA || r.id === fx.householdA).length
            : 0;
          t.check(leaked === 0, `${table} 전체 조회에 A 행 ${leaked}건`);
        }
        return { pass: t.pass, detail: t.detail('B1 토큰으로 가족 A 행 0건') };
      },
    },
    {
      id: 'S-14',
      title: '다른 가족 데이터 추가·수정·삭제 불가 (Supabase 직접)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const before = await snapshotA(http, fx);
        const bodies = insertBodies(fx);

        for (const [table, body] of Object.entries(bodies)) {
          const res = await http.rest(table, { token: fx.B1.token, method: 'POST', body, headers: prefer });
          t.check(!ok2xx(res.status), `${table} 추가 ${res.status}`);
        }
        const inv = await http.rest('household_invites', {
          token: fx.B1.token,
          method: 'POST',
          body: { household_id: fx.householdA, code_hash: 'x'.repeat(64), expires_at: '2099-01-01T00:00:00Z' },
          headers: prefer,
        });
        t.check(!ok2xx(inv.status), `household_invites 추가 ${inv.status}`);

        for (const table of [...FEATURE_TABLES, 'households', 'household_members']) {
          const id = fx.idsA[table];
          const upd = await http.rest(`${table}?id=eq.${id}`, { token: fx.B1.token, method: 'PATCH', body: UPDATE_BODIES[table], headers: prefer });
          t.check(noRows(upd), `${table} 수정 ${upd.status}`);
          const del = await http.rest(`${table}?id=eq.${id}`, { token: fx.B1.token, method: 'DELETE', headers: prefer });
          t.check(noRows(del), `${table} 삭제 ${del.status}`);
        }
        sameSnapshot(before, await snapshotA(http, fx), t, '공격 뒤');

        // 대조군: 같은 본문을 A1이 넣으면 성공해야 "형식 오류가 아니라 권한 때문에 막혔다"고 볼 수 있어요.
        const control = insertBodies(fx);
        for (const [table, body] of Object.entries(control)) {
          const res = await http.rest(table, { token: fx.A1.token, method: 'POST', body, headers: { Prefer: 'return=minimal' } });
          t.check(ok2xx(res.status), `대조군 A1 ${table} 추가 ${res.status}`);
        }
        return { pass: t.pass, detail: t.detail('B1의 추가·수정·삭제 모두 막힘, A 데이터 그대로, 대조군(A1) 성공') };
      },
    },
    {
      id: 'S-15',
      title: '다른 가족 리소스 접근 불가 (백엔드 API, ID 바꿔치기)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const before = await snapshotA(http, fx);
        const denied = (res) => res.status === 404 || res.status === 403;

        for (const [path, table, patch] of API_RESOURCES) {
          const id = fx.idsA[table];
          for (const [method, body] of [['GET'], ['PATCH', patch], ['DELETE']]) {
            const res = await api(fx.B1, `${path}/${id}`, { method, body });
            t.check(denied(res), `${method} ${path}/:id ${res.status}`);
          }
        }
        for (const method of ['POST', 'DELETE']) {
          const res = await api(fx.B1, `/chores/${fx.choreA}/complete?date=${fx.today}`, { method });
          t.check(denied(res), `${method} /chores/:id/complete ${res.status}`);
        }
        for (const [path, id] of [
          ['/calendar-feeds', fx.idsA.calendar_feeds],
          ['/photos', fx.photoA.id],
        ]) {
          const res = await api(fx.B1, `${path}/${id}`, { method: 'DELETE' });
          t.check(denied(res), `DELETE ${path}/:id ${res.status}`);
        }
        // A의 사진 파일 경로로 등록 시도: 존재 여부를 알려 주지 않고 거부
        const reg = await api(fx.B1, '/photos', { method: 'POST', body: { storage_path: fx.photoA.storage_path, width: 1, height: 1 } });
        t.check([400, 403, 404].includes(reg.status) && reg.json?.error?.code !== 'CONFLICT', `POST /photos(A 경로) ${shortStatus(reg)}`);
        // 가족 설정은 내 가족 기준: B1이 GET /household하면 B만
        const hh = await api(fx.B1, '/household');
        t.check(hh.json?.household?.id === fx.householdB, `GET /household → ${hh.json?.household?.id === fx.householdA ? 'A 가족!' : hh.status}`);

        sameSnapshot(before, await snapshotA(http, fx), t, '공격 뒤');
        return { pass: t.pass, detail: t.detail('모두 404/403, A 데이터 그대로') };
      },
    },
    {
      id: 'S-16',
      title: '권한 올리기 불가 (부모 → 관리자, 다른 가족으로 옮기기)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const attempts = [
          [fx.A2, fx.memberA2, { role: 'admin' }, 'A2 role=admin'],
          [fx.A2, fx.memberA2, { household_id: fx.householdB }, 'A2 household_id→B'],
          [fx.A2, fx.memberA2, { user_id: fx.B1.id }, 'A2 user_id 바꾸기'],
          [fx.A2, fx.memberA1, { role: 'parent' }, 'A2가 A1 강등'],
          [fx.B1, fx.memberB1, { household_id: fx.householdA }, 'B1 household_id→A'],
        ];
        for (const [user, memberId, body, label] of attempts) {
          const res = await http.rest(`household_members?id=eq.${memberId}`, { token: user.token, method: 'PATCH', body, headers: prefer });
          t.check(noRows(res), `${label} ${res.status}`);
        }
        // 직접 관리자 행 추가
        const add = await http.rest('household_members', {
          token: fx.A2.token,
          method: 'POST',
          body: { household_id: fx.householdA, user_id: fx.A2.id, display_name: 'x', role: 'admin' },
          headers: prefer,
        });
        t.check(!ok2xx(add.status), `A2 관리자 행 추가 ${add.status}`);
        // 백엔드 관리자 전용 경로
        const inv = await api(fx.A2, '/invites', { method: 'POST', body: {} });
        t.check(inv.status === 403, `A2 초대 발급 ${inv.status}`);
        const del = await api(fx.A2, `/members/${fx.childA}`, { method: 'DELETE' });
        t.check(del.status === 403, `A2 구성원 삭제 ${del.status}`);

        const roles = await http.rest(`household_members?select=id,role,household_id&household_id=eq.${fx.householdA}`, { token: fx.A1.token });
        const roleOf = (id) => roles.json?.find((r) => r.id === id)?.role;
        t.check(roleOf(fx.memberA2) === 'parent' && roleOf(fx.memberA1) === 'admin', 'A 역할이 바뀜');
        const me = await api(fx.B1, '/me');
        t.check(me.json?.household?.id === fx.householdB, 'B1 가족이 바뀜');
        return { pass: t.pass, detail: t.detail('모두 거부, 역할·소속 그대로') };
      },
    },
    {
      id: 'S-17',
      title: '서버 권한 함수(RPC)는 3개뿐, anon 실행 불가',
      async run() {
        const t = new Tally();
        const expected = ['create_household', 'create_invite', 'join_household'];
        for (const fn of expected) {
          const res = await http.rest(`rpc/${fn}`, { method: 'POST', body: fn === 'create_household' ? { name: 'x' } : fn === 'join_household' ? { code: 'x' } : {} });
          t.check(!ok2xx(res.status), `anon ${fn} ${res.status}`);
        }
        let found;
        if (local) {
          const { rows } = await db.query(
            `select p.proname,
                    has_function_privilege('authenticated', p.oid, 'execute') as auth_exec,
                    has_function_privilege('anon', p.oid, 'execute') as anon_exec
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`,
          );
          found = rows.filter((r) => r.auth_exec).map((r) => r.proname).sort();
          const anon = rows.filter((r) => r.anon_exec).map((r) => r.proname);
          t.check(anon.length === 0, `anon 실행 가능: ${anon.join(', ')}`);
        } else {
          // 운영: 로그인 사용자에게 보이는 API 목록(OpenAPI)에서 rpc 경로를 세요.
          const spec = await http.rest('', { token: ctx.fx.B1.token, headers: { Accept: 'application/openapi+json' } });
          // Supabase Cloud는 공개 키로 OpenAPI 목록을 보여 주지 않아요(401/403). 그러면 anon 실행 거부만 확인하고,
          // 함수 목록은 Supabase MCP execute_sql로 확인하라고 표시해요(WU-17).
          if (spec.status === 401 || spec.status === 403) {
            if (!t.pass) return { pass: false, detail: t.detail('') };
            return {
              pass: null,
              detail: `anon 실행 3개 모두 거부. 함수 목록은 OpenAPI ${spec.status}라 Supabase MCP execute_sql로 확인 (authenticated 실행 가능 함수가 ${expected.join(', ')}뿐인지)`,
            };
          }
          found = Object.keys(spec.json?.paths ?? {})
            .filter((p) => p.startsWith('/rpc/'))
            .map((p) => p.slice(5))
            .sort();
          t.check(ok2xx(spec.status), `OpenAPI 조회 ${spec.status}`);
        }
        t.check(JSON.stringify(found) === JSON.stringify(expected), `로그인 사용자 실행 가능: ${found.join(', ') || '없음'}`);
        return { pass: t.pass, detail: t.detail(`실행 가능 함수 ${found.join(', ')}`) };
      },
    },
    {
      id: 'S-18',
      title: 'security definer 함수의 search_path 고정',
      localOnly: 'Supabase MCP execute_sql로 확인',
      async run() {
        const { rows } = await db.query(
          `select n.nspname || '.' || p.proname as fn
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where p.prosecdef and n.nspname in ('public', 'private')
             and not coalesce(p.proconfig::text[] && array['search_path=""', 'search_path=', 'search_path=pg_catalog'], false)`,
        );
        const { rows: all } = await db.query(
          `select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where p.prosecdef and n.nspname in ('public', 'private')`,
        );
        return { pass: rows.length === 0, detail: rows.length ? `고정 안 됨: ${rows.map((r) => r.fn).join(', ')}` : `${all[0].n}개 모두 search_path 고정` };
      },
    },
    {
      id: 'S-19',
      title: 'private 스키마 비노출',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        for (const fn of ['is_household_member', 'is_household_admin', 'photo_folder_has_room']) {
          const viaProfile = await http.rest(`rpc/${fn}`, {
            token: fx.B1.token,
            method: 'POST',
            body: fn === 'photo_folder_has_room' ? { p_name: `${fx.householdA}/x.jpg` } : { p_household_id: fx.householdA },
            headers: { 'Content-Profile': 'private' },
          });
          t.check(!ok2xx(viaProfile.status), `private.${fn} ${viaProfile.status}`);
          const viaPublic = await http.rest(`rpc/${fn}`, { token: fx.B1.token, method: 'POST', body: {} });
          t.check(!ok2xx(viaPublic.status), `public.${fn} ${viaPublic.status}`);
        }
        const read = await http.rest('household_members?select=id', { token: fx.B1.token, headers: { 'Accept-Profile': 'private' } });
        t.check(!ok2xx(read.status), `Accept-Profile: private ${read.status}`);
        return { pass: t.pass, detail: t.detail('private 스키마 호출 모두 거부') };
      },
    },

    // ----------------------------------------------------------------- 3.3 사진 저장소
    {
      id: 'S-30',
      title: '사진 버킷 비공개 (공개 주소로 접근 불가)',
      async run() {
        const res = await http.storage(`object/public/family-photos/${ctx.fx.photoA.storage_path}`);
        return { pass: !ok2xx(res.status), detail: `공개 주소 ${res.status}` };
      },
    },
    {
      id: 'S-31',
      title: '다른 가족 사진 조회·목록·다운로드·삭제·덮어쓰기 불가',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const p = fx.photoA.storage_path;
        const tok = { token: fx.B1.token };
        const dl = await http.storage(`object/authenticated/family-photos/${p}`, tok);
        t.check(!ok2xx(dl.status), `다운로드 ${dl.status}`);
        const info = await http.storage(`object/info/authenticated/family-photos/${p}`, tok);
        t.check(!ok2xx(info.status), `정보 ${info.status}`);
        const list = await http.storage('object/list/family-photos', { ...tok, method: 'POST', body: { prefix: fx.householdA, limit: 100 } });
        t.check(noRows(list), `목록 ${Array.isArray(list.json) ? `${list.json.length}건` : list.status}`);
        const sign = await http.storage(`object/sign/family-photos/${p}`, { ...tok, method: 'POST', body: { expiresIn: 60 } });
        t.check(!ok2xx(sign.status), `보기 주소 발급 ${sign.status}`);
        const over = await http.storage(`object/family-photos/${p}`, {
          ...tok,
          method: 'PUT',
          raw: PNG,
          headers: { 'Content-Type': 'image/png', 'x-upsert': 'true' },
        });
        t.check(!ok2xx(over.status), `덮어쓰기 ${over.status}`);
        const del = await http.storage('object/family-photos', { ...tok, method: 'DELETE', body: { prefixes: [p] } });
        t.check(noRows(del), `삭제 ${Array.isArray(del.json) ? `${del.json.length}건` : del.status}`);
        // A1은 여전히 원본을 받을 수 있어요.
        const res = await fetch(`${config.supabaseUrl}/storage/v1/object/authenticated/family-photos/${p}`, {
          headers: { apikey: config.publishableKey, Authorization: `Bearer ${fx.A1.token}` },
        });
        const bytes = new Uint8Array(await res.arrayBuffer());
        t.check(res.status === 200 && Buffer.from(bytes).equals(Buffer.from(PNG)), `A1 원본 확인 ${res.status}`);
        return { pass: t.pass, detail: t.detail('B1의 모든 시도 거부, A 원본 그대로') };
      },
    },
    {
      id: 'S-32',
      title: '다른 가족 경로에 업로드 불가',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const up = (user, folder) =>
          http.storage(`object/family-photos/${folder}/${randomUUID()}.jpg`, {
            token: user.token,
            method: 'POST',
            raw: PNG,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        const attack = await up(fx.B1, fx.householdA);
        t.check(!ok2xx(attack.status), `B1 → A 폴더 ${attack.status}`);
        const control = await up(fx.B1, fx.householdB);
        t.check(ok2xx(control.status), `대조군 B1 → 자기 폴더 ${control.status}`);
        return { pass: t.pass, detail: t.detail('A 폴더 거부, 대조군(자기 폴더) 허용') };
      },
    },
    {
      id: 'S-34',
      title: '이미지가 아닌 형식 차단 (서버 기준)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const body = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        for (const type of ['text/html', 'image/svg+xml']) {
          const issued = await api(fx.B1, '/photos/upload-url', { method: 'POST', body: { content_type: 'image/png' } });
          if (!t.check(issued.status === 201, `업로드 주소 발급 ${issued.status}`)) continue;
          const res = await http.url(issued.json.upload.signed_url, { method: 'PUT', raw: body, headers: { 'Content-Type': type } });
          t.check(!ok2xx(res.status), `서명 주소로 ${type} ${res.status}`);
          const direct = await http.storage(`object/family-photos/${fx.householdB}/${randomUUID()}.png`, {
            token: fx.B1.token,
            method: 'POST',
            raw: body,
            headers: { 'Content-Type': type },
          });
          t.check(!ok2xx(direct.status), `직접 업로드 ${type} ${direct.status}`);
          // 백엔드 발급도 형식을 거부해요.
          const bad = await api(fx.B1, '/photos/upload-url', { method: 'POST', body: { content_type: type } });
          t.check(bad.status === 400, `${type} 업로드 주소 발급 ${bad.status}`);
        }
        return { pass: t.pass, detail: t.detail('text/html·SVG 모두 거부') };
      },
    },

    // ----------------------------------------------------------------- 3.4 실시간
    {
      id: 'S-40',
      title: '다른 가족 실시간 알림을 받을 수 없음 (+ 구성원도 채널에 직접 보낼 수 없음)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const topic = `household:${fx.householdA}`;
        const owner = await subscribe(config, fx.A1.token, topic);
        const attacker = await subscribe(config, fx.B1.token, topic);
        const sender = await subscribe(config, fx.A2.token, topic);
        try {
          t.check(owner.status === 'SUBSCRIBED', `대조군 A1 구독 ${owner.status}`);
          t.check(sender.status === 'SUBSCRIBED', `대조군 A2 구독 ${sender.status}`);
          t.check(attacker.status !== 'SUBSCRIBED', `B1 구독 ${attacker.status}`);

          // A1이 추가·수정·삭제
          const memo = await api(fx.A1, '/memos', { method: 'POST', body: { content: '실시간 점검' } });
          const id = memo.json?.memo?.id;
          await api(fx.A1, `/memos/${id}`, { method: 'PATCH', body: { content: '실시간 점검 2' } });
          await api(fx.A1, `/memos/${id}`, { method: 'DELETE' });

          // 구성원(A2)이 채널에 직접 보내기 (realtime.messages insert 정책 없음 → A1에게 전달되지 않아야 해요)
          const before = owner.messages.length;
          await sender.channel.send({ type: 'broadcast', event: 'change', payload: { table: 'forged', op: 'INSERT' } });
          await sleep(4000);

          const ops = owner.messages.map((m) => m.payload?.op);
          t.check(['insert', 'update', 'delete'].every((op) => ops.includes(op)), `대조군 A1 알림 ${ops.join('/') || '없음'}`);
          t.check(attacker.messages.length === 0, `B1이 받은 알림 ${attacker.messages.length}개`);
          const forged = owner.messages.slice(before).filter((m) => m.payload?.table === 'forged').length;
          t.check(forged === 0, `직접 보낸 위조 알림 ${forged}개 전달됨`);
          // payload.id는 Realtime이 붙이는 메시지 id예요(realtime.messages 행). 행 id와 같으면 안 돼요.
          const extraKeys = [...new Set(owner.messages.flatMap((m) => Object.keys(m.payload ?? {})))].filter(
            (k) => !['op', 'table', 'id'].includes(k),
          );
          t.check(extraKeys.length === 0, `알림에 table·op 밖의 값: ${extraKeys.join(', ')}`);
          t.check(owner.messages.every((m) => m.payload?.id !== id), '알림 id가 메모 행 id와 같음');
        } finally {
          await owner.close();
          await attacker.close();
          await sender.close();
        }
        return { pass: t.pass, detail: t.detail('B1 구독 거부·알림 0개, A1은 추가·수정·삭제 알림({table, op}만) 받음, A2가 보낸 위조 알림 전달 안 됨') };
      },
    },
    {
      id: 'S-41',
      title: '로그인 없이 실시간 구독 불가',
      async run() {
        const { fx } = ctx;
        const anon = await subscribe(config, undefined, `household:${fx.householdA}`);
        try {
          await api(fx.A1, '/lists', { method: 'POST', body: { list_type: 'todo', title: '실시간 anon 점검' } });
          await sleep(3000);
          const pass = anon.status !== 'SUBSCRIBED' && anon.messages.length === 0;
          return { pass, detail: `구독 ${anon.status}, 알림 ${anon.messages.length}개` };
        } finally {
          await anon.close();
        }
      },
    },

    // ----------------------------------------------------------------- 3.5 비밀 정보 (응답)
    {
      id: 'S-53',
      title: 'API 응답에 iCal 전체 주소·다른 구성원 이메일 없음',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const feeds = await api(fx.A2, '/calendar-feeds');
        t.check(feeds.status === 200 && !feeds.text.includes('private-0123456789abcdef'), `캘린더 목록 ${feeds.status}`);
        for (const path of ['/members', '/dashboard', '/household', '/photos']) {
          const res = await api(fx.A2, path);
          t.check(res.status === 200, `${path} ${res.status}`);
          t.check(!res.text.includes(fx.A1.email) && !res.text.includes('private-0123456789abcdef'), `${path}에 A1 이메일 또는 iCal 주소`);
        }
        return { pass: t.pass, detail: t.detail('가린 주소만, 다른 구성원 이메일 없음') };
      },
    },

    // ----------------------------------------------------------------- 3.6 입력 검증
    {
      id: 'S-63',
      title: '서버 입력 검증 (잘못된 타입·추가 필드·긴 값 → 400, 저장 안 됨)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const countMemos = async () => (await api(fx.A1, '/memos')).json?.memos?.length;
        const countEvents = async () => (await api(fx.A1, '/events')).json?.events?.length;
        const memosBefore = await countMemos();
        const eventsBefore = await countEvents();
        const start = new Date(Date.now() + 86_400_000).toISOString();
        const cases = [
          ['/memos', { content: 123 }, '숫자 타입'],
          ['/memos', { content: 'x', household_id: fx.householdB }, '추가 필드 household_id'],
          ['/memos', { content: 'x', author_member_id: fx.memberA2 }, '추가 필드 author_member_id'],
          ['/memos', { content: 'a'.repeat(10_000) }, '1만 자'],
          ['/memos', { content: '   ' }, '공백만'],
          ['/memos', [{ content: 'x' }], '배열 본문'],
          ['/events', { title: 'x', starts_at: start, ends_at: '2000-01-01T00:00:00Z' }, '끝이 시작보다 빠름'],
          ['/events', { title: 'x', starts_at: '2026-02-30T10:00:00Z', ends_at: start }, '없는 날짜'],
          ['/lists', { list_type: 'evil', title: 'x' }, '허용 안 된 값'],
          ['/chores', { member_id: fx.childA, title: 'x', points: 100000 }, '범위 밖 포인트'],
        ];
        for (const [path, body, label] of cases) {
          const res = await api(fx.A1, path, { method: 'POST', body });
          t.check(res.status === 400, `${label} ${res.status}`);
        }
        const patch = await api(fx.A1, `/members/${fx.memberA2}`, { method: 'PATCH', body: { role: 'admin' } });
        t.check(patch.status === 400, `구성원 role 수정 ${patch.status}`);
        t.check((await countMemos()) === memosBefore, '메모가 저장됨');
        t.check((await countEvents()) === eventsBefore, '일정이 저장됨');
        return { pass: t.pass, detail: t.detail('모두 400, 저장 안 됨') };
      },
    },

    // ----------------------------------------------------------------- 3.7 SSRF
    {
      id: 'S-70',
      title: '구글 캘린더 주소만 허용 (내부 주소·다른 도메인·file:// 거부)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const bad = [
          'http://localhost/basic.ics',
          'http://127.0.0.1/basic.ics',
          'http://169.254.169.254/latest/meta-data/',
          'http://10.0.0.1/basic.ics',
          'http://192.168.0.1/basic.ics',
          'http://[::1]/basic.ics',
          'file:///etc/passwd',
          'https://evil.example/basic.ics',
          'http://calendar.google.com/calendar/ical/a/public/basic.ics',
          'https://calendar.google.com.evil.example/calendar/ical/a/public/basic.ics',
          'https://calendar.google.com@127.0.0.1/calendar/ical/a/public/basic.ics',
          'https://calendar.google.com:8080/calendar/ical/a/public/basic.ics',
          'https://calendar.google.com/calendar/ical/a/public/basic.ics?redirect=http://127.0.0.1',
          'https://calendar.google.com/calendar/ical/a/../../../etc/basic.ics',
        ];
        const before = (await api(fx.A1, '/calendar-feeds')).json?.calendar_feeds?.length;
        for (const url of bad) {
          const res = await api(fx.A1, '/calendar-feeds', { method: 'POST', body: { member_id: fx.memberA1, label: 'x', ical_url: url } });
          t.check(res.status === 400, `${url.slice(0, 40)} ${res.status}`);
        }
        t.check((await api(fx.A1, '/calendar-feeds')).json?.calendar_feeds?.length === before, '거부된 주소가 저장됨');

        // DB에 직접 넣은 내부 주소도 백엔드가 가져올 때 다시 막아요 (구성원은 Supabase로 직접 쓸 수 있음).
        const direct = await http.rest('calendar_feeds', {
          token: fx.A1.token,
          method: 'POST',
          body: { household_id: fx.householdA, member_id: fx.memberA1, label: 'ssrf', ical_url: 'https://169.254.169.254/latest/meta-data/' },
          headers: prefer,
        });
        if (t.check(ok2xx(direct.status), `직접 넣기(대조) ${direct.status}`)) {
          const dash = await api(fx.A1, `/dashboard?date=${fx.today}`);
          const err = dash.json?.errors?.find((e) => e.part === 'calendar' && e.label === 'ssrf');
          t.check(dash.status === 200 && err && /구글 캘린더 주소가 아니라서/.test(err.message ?? ''), `가져올 때 다시 검사 ${dash.status} ${err?.code ?? '오류 없음'}`);
          await http.rest(`calendar_feeds?id=eq.${direct.json[0].id}`, { token: fx.A1.token, method: 'DELETE' });
        }
        return { pass: t.pass, detail: t.detail(`허용 안 된 주소 ${bad.length}개 모두 400, 가져올 때도 차단`) };
      },
    },
    {
      id: 'S-71',
      title: '리다이렉트로 우회 불가 (+ S-72 응답 크기·시간 제한)',
      localOnly: '같은 코드라 로컬 결과로 갈음 (운영 주소로는 흉내 낼 수 없음)',
      async run() {
        // 로컬 가짜 서버로 리다이렉트·큰 응답·느린 응답을 흉내 내는 백엔드 테스트를 실행해요 (가입 없음).
        try {
          const out = execSync('npx vitest run test/external.services.test.ts -t "fetchText|S-70, S-71"', {
            cwd: `${ROOT}/back`,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          const m = /Tests\s+(\d+) passed/.exec(out);
          return { pass: Boolean(m), detail: `백엔드 외부 호출 테스트 ${m ? `${m[1]}개 통과` : '결과를 읽지 못함'} (리다이렉트 거부, 크기·시간 제한)` };
        } catch (e) {
          const out = `${e.stdout ?? ''}`;
          const m = /Tests\s+(.*)/.exec(out);
          return { pass: false, detail: `백엔드 외부 호출 테스트 실패: ${m ? m[1] : 'vitest 실행 오류'}` };
        }
      },
    },

    // ----------------------------------------------------------------- 3.8 HTTP
    {
      id: 'S-81',
      title: 'CORS 제한 (다른 Origin에 허용 헤더 없음)',
      async run() {
        const t = new Tally();
        const evil = { Origin: 'https://evil.example' };
        const get = await http.api('/health', { headers: evil });
        t.check(!get.headers.get('access-control-allow-origin'), `GET /health 허용 헤더 ${get.headers.get('access-control-allow-origin')}`);
        const apiGet = await http.api('/api/v1/me', { token: ctx.fx.B1.token, headers: evil });
        t.check(!apiGet.headers.get('access-control-allow-origin') && !ok2xx(apiGet.status), `GET /api/v1/me ${apiGet.status}`);
        const pre = await http.api('/api/v1/me', {
          method: 'OPTIONS',
          headers: { ...evil, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
        });
        t.check(!pre.headers.get('access-control-allow-origin'), `사전 요청 ${pre.status}`);
        const sub = await http.api('/health', { headers: { Origin: 'https://evil.example.onrender.com' } });
        t.check(!sub.headers.get('access-control-allow-origin'), `비슷한 주소 ${sub.status}`);
        return { pass: t.pass, detail: t.detail('허용 헤더 없음 (403)') };
      },
    },
    {
      id: 'S-85',
      title: '요청 크기 제한 (1MB JSON → 413, 서버 정상)',
      async run() {
        const t = new Tally();
        const big = JSON.stringify({ content: 'a'.repeat(1_100_000) });
        const res = await http.api('/api/v1/memos', {
          token: ctx.fx.A1.token,
          method: 'POST',
          raw: big,
          headers: { 'Content-Type': 'application/json' },
        });
        t.check(res.status === 413, `1.1MB ${shortStatus(res)}`);
        const health = await http.api('/health');
        t.check(health.status === 200, `이후 /health ${health.status}`);
        return { pass: t.pass, detail: t.detail('413, 서버 정상') };
      },
    },

    // ----------------------------------------------------------------- 3.10 탈퇴·삭제
    {
      id: 'S-105',
      title: '탈퇴·삭제 권한 (다른 사용자 탈퇴, 다른 가족 삭제, 부모의 가족 삭제 거부)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const parent = await api(fx.A2, '/household', { method: 'DELETE', body: { name: fx.nameA } });
        t.check(parent.status === 403, `A2(부모) 가족 삭제 ${parent.status}`);
        const other = await api(fx.B1, '/household', { method: 'DELETE', body: { name: fx.nameA } });
        t.check(other.status === 400 && other.json?.error?.code === 'CONFIRMATION_MISMATCH', `B1이 A 이름으로 삭제 ${shortStatus(other)}`);
        const extra = await api(fx.B1, '/me', { method: 'DELETE', body: { confirm: LEAVE_CONFIRM, user_id: fx.A1.id } });
        t.check(extra.status === 400, `B1이 user_id 넣어 탈퇴 ${extra.status}`);
        for (const [user, label] of [[fx.A2, 'A2'], [fx.B1, 'B1']]) {
          const res = await http.rest(`households?id=eq.${fx.householdA}`, { token: user.token, method: 'DELETE', headers: prefer });
          t.check(noRows(res), `${label} households 직접 삭제 ${res.status}`);
        }
        const authDel = await http.auth(`admin/users/${fx.A1.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${fx.B1.token}` } });
        t.check(!ok2xx(authDel.status), `B1이 Auth 관리 API로 A1 삭제 ${authDel.status}`);

        const a1 = await api(fx.A1, '/me');
        t.check(a1.status === 200 && a1.json?.household?.id === fx.householdA, 'A1 계정·가족이 사라짐');
        const b1 = await api(fx.B1, '/me');
        t.check(b1.status === 200 && b1.json?.household?.id === fx.householdB, 'B1 가족이 사라짐');
        return { pass: t.pass, detail: t.detail('모두 거부, 계정·가족 그대로') };
      },
    },
    {
      id: 'S-104',
      title: '가족 삭제가 완전함 (모든 테이블·사진 파일 0)',
      async run() {
        const { fx } = ctx;
        const t = new Tally();
        const del = await api(fx.A1, '/household', { method: 'DELETE', body: { name: fx.nameA } });
        if (!t.check(del.status === 204, `가족 삭제 ${shortStatus(del)}`)) return { pass: false, detail: t.detail('') };
        fx.householdADeleted = true;

        const me = await api(fx.A2, '/me');
        t.check(me.status === 200 && me.json?.household === null, `A2 /me 가족 ${me.json?.household === null ? '없음' : '남음'}`);
        if (!local) {
          // 운영: RLS 너머는 볼 수 없어서 A1 기준으로만 확인하고, 전체 수는 MCP SQL로 따로 봐요.
          const left = await http.rest(`household_members?select=id&household_id=eq.${fx.householdA}`, { token: fx.A1.token });
          t.check(noRows(left), 'A1에게 구성원 행이 보임');
          return { pass: t.pass ? null : false, detail: t.pass ? `API 기준 삭제 확인. 전체 행·파일 수는 Supabase MCP execute_sql로 확인 (household_id ${fx.householdA})` : t.detail('') };
        }
        const parts = ALL_TABLES.map((table) =>
          table === 'households'
            ? `select 'households' as t, count(*)::int as n from public.households where id = $1`
            : `select '${table}' as t, count(*)::int as n from public.${table} where household_id = $1`,
        );
        parts.push(`select 'storage.objects' as t, count(*)::int as n from storage.objects where bucket_id = 'family-photos' and name like $1::text || '/%'`);
        const { rows } = await db.query(parts.join(' union all '), [fx.householdA]);
        const left = rows.filter((r) => r.n > 0);
        t.check(left.length === 0, `남은 행: ${left.map((r) => `${r.t} ${r.n}`).join(', ')}`);
        return { pass: t.pass, detail: t.detail(`${rows.length}곳 모두 0`) };
      },
    },
    {
      id: 'S-103',
      title: '탈퇴한 사용자의 이전 토큰 거부 (백엔드)',
      async run() {
        const { fx } = ctx;
        const res = await api(fx.A2, '/me', { method: 'DELETE', body: { confirm: LEAVE_CONFIRM } });
        if (res.status !== 200 && res.status !== 204) return { pass: false, detail: `A2 탈퇴 ${shortStatus(res)}` };
        fx.A2.deleted = true;
        const after = await api(fx.A2, '/me');
        const rest = await http.rest('household_members?select=id', { token: fx.A2.token });
        return {
          pass: after.status === 401 && noRows(rest),
          detail: `탈퇴 뒤 이전 토큰: API ${after.status}, Supabase 직접 ${Array.isArray(rest.json) ? `${rest.json.length}건` : rest.status}`,
        };
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// Realtime: private 채널 구독 (supabase-js, Node 22+ WebSocket)
// ---------------------------------------------------------------------------
async function subscribe(config, token, topic) {
  const client = createClient(config.supabaseUrl, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  if (token) await client.realtime.setAuth(token);
  const messages = [];
  let status = 'TIMED_OUT';
  const channel = client.channel(topic, { config: { private: true } });
  channel.on('broadcast', { event: 'change' }, (msg) => messages.push(msg));
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 15_000);
    channel.subscribe((s) => {
      status = s;
      if (s !== 'CLOSED') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return {
    get status() {
      return status;
    },
    messages,
    channel,
    async close() {
      await client.removeAllChannels();
      client.realtime.disconnect();
    },
  };
}
