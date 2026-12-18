// 테스트 계정·가족·데이터 만들기와 정리
//
// 가족 A: 관리자 A1 + 부모 A2 (초대 코드로 합류) + 아이 프로필, 모든 기능 테이블에 한 줄 이상, 사진 1장
// 가족 B: 관리자 B1 (공격자 역할)
// 정리: 앱의 탈퇴 API(DELETE /api/v1/me)로 지워요. secret 키는 쓰지 않아요.

import { randomUUID } from 'node:crypto';
import { ok2xx, randomPassword, shortStatus } from './http.mjs';

export const LEAVE_CONFIRM = '탈퇴합니다';

/** 가족 데이터 테이블 (TS §6). household_invites는 정책이 없는 표라 따로 다뤄요. */
export const FEATURE_TABLES = [
  'events',
  'calendar_feeds',
  'timetable_entries',
  'supplies',
  'academy_schedules',
  'chore_templates',
  'chore_completions',
  'meals',
  'list_items',
  'memos',
  'anniversaries',
  'photos',
];
export const ALL_TABLES = ['households', 'household_members', 'household_invites', ...FEATURE_TABLES];

// 1x1 PNG
export const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
);

export function seoulDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
}

function expect2xx(res, step) {
  if (!ok2xx(res.status)) throw new Error(`준비 단계 실패: ${step} (${shortStatus(res)})`);
  return res.json;
}

export async function signUp(http, config, label) {
  const email = `sc-${label}-${randomUUID().slice(0, 8)}@${config.emailDomain}`;
  const res = await http.auth('signup', {
    method: 'POST',
    body: { email, password: randomPassword(), data: { display_name: `점검 ${label}` } },
  });
  const json = expect2xx(res, `${label} 가입`);
  if (!json?.access_token || !json?.user?.id) {
    throw new Error(`준비 단계 실패: ${label} 가입 후 세션이 없어요 (이메일 확인이 켜져 있나요?)`);
  }
  return { label, id: json.user.id, email, token: json.access_token, deleted: false };
}

/** 점검에 쓸 두 가족과 데이터를 만들어요. 만든 사용자는 users 배열에 바로 넣어 실패해도 정리돼요. */
export async function createFixtures(http, config, users) {
  const tag = randomUUID().slice(0, 6);
  const A1 = await signUp(http, config, 'a1');
  users.push(A1);
  const A2 = await signUp(http, config, 'a2');
  users.push(A2);
  const B1 = await signUp(http, config, 'b1');
  users.push(B1);

  const api = (user, path, opts = {}) => http.api(`/api/v1${path}`, { token: user.token, ...opts });

  const nameA = `점검 가족 A ${tag}`;
  const nameB = `점검 가족 B ${tag}`;
  const householdA = expect2xx(await api(A1, '/households', { method: 'POST', body: { name: nameA } }), 'A 가족 만들기').household.id;
  const householdB = expect2xx(await api(B1, '/households', { method: 'POST', body: { name: nameB } }), 'B 가족 만들기').household.id;

  const { code } = expect2xx(await api(A1, '/invites', { method: 'POST', body: {} }), '초대 코드 발급');
  expect2xx(await api(A2, '/households/join', { method: 'POST', body: { code } }), 'A2 합류');

  const memberA1 = expect2xx(await api(A1, '/me'), 'A1 /me').member.id;
  const memberA2 = expect2xx(await api(A2, '/me'), 'A2 /me').member.id;
  const memberB1 = expect2xx(await api(B1, '/me'), 'B1 /me').member.id;
  const childA = expect2xx(
    await api(A1, '/members', { method: 'POST', body: { display_name: '점검 아이' } }),
    '아이 프로필',
  ).member.id;

  const today = seoulDate();
  const start = new Date(Date.now() + 86_400_000).toISOString();
  const end = new Date(Date.now() + 90_000_000).toISOString();
  const post = async (path, body, step) => expect2xx(await api(A1, path, { method: 'POST', body }), step);

  await post('/events', { title: '점검 일정', starts_at: start, ends_at: end }, '일정');
  await post('/timetable', { member_id: childA, weekday: 1, period: 1, subject: '국어' }, '시간표');
  await post('/supplies', { member_id: childA, weekday: 1, item: '실내화' }, '준비물');
  await post('/academies', { member_id: childA, name: '점검 학원', weekday: 1, start_time: '15:00', end_time: '16:00' }, '학원');
  const chore = (await post('/chores', { member_id: childA, title: '점검 할 일' }, '할 일')).chore;
  expect2xx(await api(A1, `/chores/${chore.id}/complete?date=${today}`, { method: 'POST' }), '할 일 체크');
  expect2xx(await api(A1, `/meals/${today}`, { method: 'PUT', body: { dinner_menu: '점검 메뉴' } }), '저녁 메뉴');
  await post('/lists', { list_type: 'shopping', title: '점검 우유' }, '목록');
  await post('/memos', { content: '점검 메모' }, '메모');
  await post('/anniversaries', { title: '점검 기념일', date: '2020-01-01' }, '기념일');
  await post(
    '/calendar-feeds',
    {
      member_id: memberA1,
      label: '점검 캘린더',
      ical_url: `https://calendar.google.com/calendar/ical/security-check-${tag}%40example.com/private-0123456789abcdef0123456789abcdef/basic.ics`,
    },
    '캘린더 주소',
  );

  // 사진 1장: 업로드 주소 → 서명 주소로 올리기 → 등록
  const upload = (await post('/photos/upload-url', { content_type: 'image/png' }, '사진 업로드 주소')).upload;
  const up = await http.url(upload.signed_url, { method: 'PUT', raw: PNG, headers: { 'Content-Type': 'image/png' } });
  if (!ok2xx(up.status)) throw new Error(`준비 단계 실패: 사진 올리기 (${up.status})`);
  const photo = (await post('/photos', { storage_path: upload.storage_path, width: 1, height: 1 }, '사진 등록')).photo;

  // 가족 A의 행 id를 A1 토큰으로 Supabase에서 직접 읽어 둬요 (공격 대상 목록)
  const idsA = {};
  for (const table of FEATURE_TABLES) {
    const res = await http.rest(`${table}?select=id&household_id=eq.${householdA}`, { token: A1.token });
    const rows = expect2xx(res, `${table} 목록`);
    if (!Array.isArray(rows) || rows.length === 0) throw new Error(`준비 단계 실패: ${table}에 행이 없어요`);
    idsA[table] = rows[0].id;
  }
  idsA.households = householdA;
  idsA.household_members = childA;

  return {
    A1,
    A2,
    B1,
    nameA,
    nameB,
    householdA,
    householdB,
    memberA1,
    memberA2,
    memberB1,
    childA,
    choreA: chore.id,
    photoA: photo,
    idsA,
    today,
  };
}

/** 앱의 탈퇴 API로 테스트 계정을 지워요. 관리자는 마지막(다른 부모 → 관리자 순서). */
export async function cleanupUsers(http, users) {
  const order = [...users].sort((a, b) => (a.label === 'a2' ? -1 : b.label === 'a2' ? 1 : 0));
  const left = [];
  for (const user of order) {
    if (user.deleted) continue;
    try {
      const res = await http.api('/api/v1/me', { token: user.token, method: 'DELETE', body: { confirm: LEAVE_CONFIRM } });
      // 401: 이미 지워졌거나 토큰이 만료됨 → 아래 남은 계정 확인에서 걸러요.
      if (ok2xx(res.status)) user.deleted = true;
      else left.push(`${user.label} (${shortStatus(res)})`);
    } catch (e) {
      left.push(`${user.label} (${e instanceof Error ? e.name : 'error'})`);
    }
  }
  return left;
}
