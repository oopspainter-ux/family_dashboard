-- WU-13 pgTAP: 실시간 반영 (Broadcast, 가족별 비공개 채널) (TS §6.4, CL S-40, S-41)
-- 실행: npm run db:test
--
-- 사용자 (seed·다른 테스트와 겹치지 않는 id)
--   A1: 가족 A 관리자   B1: 가족 B 관리자   N: 가족 없는 사용자
-- 받기 권한은 Realtime 서버처럼 realtime.topic 설정에 채널 이름을 넣고
-- 그 역할로 realtime.messages를 조회해서 확인해요.

begin;
create extension if not exists pgtap with schema extensions;

select plan(30);

-- ---------------------------------------------------------------------------
-- 준비 (postgres 권한)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('a4a4a4a4-0000-4000-8000-000000000001', 'wu13-a1@test.local'),
  ('b4b4b4b4-0000-4000-8000-000000000001', 'wu13-b1@test.local'),
  ('c4c4c4c4-0000-4000-8000-000000000001', 'wu13-n@test.local');

insert into public.households (id, name) values
  ('a4a4a4a4-0000-4000-8000-0000000000aa', '실시간 가족 A'),
  ('b4b4b4b4-0000-4000-8000-0000000000bb', '실시간 가족 B');

insert into public.household_members (household_id, user_id, display_name, role) values
  ('a4a4a4a4-0000-4000-8000-0000000000aa', 'a4a4a4a4-0000-4000-8000-000000000001', 'A1', 'admin'),
  ('b4b4b4b4-0000-4000-8000-0000000000bb', 'b4b4b4b4-0000-4000-8000-000000000001', 'B1', 'admin');

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- 지금 역할이 채널 p_topic에서 받을 수 있는 메시지 수
create function pg_temp.n_receive(p_topic text) returns bigint language plpgsql as $$
declare n bigint;
begin
  perform set_config('realtime.topic', p_topic, true);
  select count(*) into n from realtime.messages where topic = p_topic;
  return n;
end;
$$;
grant execute on function pg_temp.n_receive(text) to authenticated, anon;

-- 가족 채널에 쌓인 메시지 (postgres 권한으로 확인)
create function pg_temp.last_payload(p_topic text) returns jsonb language sql as $$
  select payload from realtime.messages where topic = p_topic
  order by inserted_at desc, id desc limit 1;
$$;

-- ---------------------------------------------------------------------------
-- 1. 구조 (8)
-- ---------------------------------------------------------------------------
select is_empty(
  $$ select tablename from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' $$,
  '가족 데이터 테이블은 Postgres 변경 알림으로 발행하지 않음');

select set_eq(
  $$ select c.relname::text from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where t.tgname = 'broadcast_household_change' and not t.tgisinternal $$,
  array[
    'households', 'household_members',
    'events', 'calendar_feeds', 'timetable_entries', 'supplies',
    'academy_schedules', 'chore_templates', 'chore_completions',
    'meals', 'list_items', 'memos', 'anniversaries', 'photos'
  ],
  '가족 데이터 테이블 14개에 변경 신호 트리거 (초대 표 제외)');

select ok(not has_function_privilege('authenticated', 'private.broadcast_household_change()', 'execute'),
  'authenticated는 트리거 함수를 직접 실행할 수 없음');
select ok(not has_function_privilege('anon', 'private.broadcast_household_change()', 'execute'),
  'anon은 트리거 함수를 직접 실행할 수 없음');
select ok(not has_function_privilege('anon', 'private.can_receive_household_topic(text)', 'execute'),
  'anon은 채널 확인 함수를 실행할 수 없음');

select policy_roles_are('realtime', 'messages', 'household_channel_receive', array['authenticated'],
  '가족 채널 받기 정책은 authenticated만');
select policy_cmd_is('realtime', 'messages', 'household_channel_receive', 'select',
  '가족 채널 정책은 받기(select)만');
select ok(
  not exists (select 1 from pg_policy where polrelid = 'realtime.messages'::regclass and polcmd in ('a', '*')),
  'realtime.messages에 보내기(insert) 정책 없음');

-- ---------------------------------------------------------------------------
-- 2. 변경 신호 (postgres 권한으로 데이터 변경) (11)
-- ---------------------------------------------------------------------------
insert into public.list_items (id, household_id, list_type, title) values
  ('a4a4a4a4-0000-4000-8000-00000000a001', 'a4a4a4a4-0000-4000-8000-0000000000aa', 'shopping', '비밀 우유');

select is(pg_temp.last_payload('household:a4a4a4a4-0000-4000-8000-0000000000aa') - 'id',
  '{"table": "list_items", "op": "insert"}'::jsonb,
  '추가하면 자기 가족 채널로 { table, op } 신호');
select ok(not (pg_temp.last_payload('household:a4a4a4a4-0000-4000-8000-0000000000aa')::text like '%비밀 우유%'),
  '신호에 행 내용(제목)은 없음');
select is((select event from realtime.messages
           where topic = 'household:a4a4a4a4-0000-4000-8000-0000000000aa'
           order by inserted_at desc, id desc limit 1),
  'change', '이벤트 이름은 change');
select ok((select bool_and(private) from realtime.messages
           where topic = 'household:a4a4a4a4-0000-4000-8000-0000000000aa'),
  '신호는 비공개 채널(private)로만 감');

update public.list_items set done = true where id = 'a4a4a4a4-0000-4000-8000-00000000a001';
select is(pg_temp.last_payload('household:a4a4a4a4-0000-4000-8000-0000000000aa') ->> 'op', 'update',
  '수정하면 update 신호');

delete from public.list_items where id = 'a4a4a4a4-0000-4000-8000-00000000a001';
select is(pg_temp.last_payload('household:a4a4a4a4-0000-4000-8000-0000000000aa') ->> 'op', 'delete',
  '삭제하면 delete 신호 (가족 채널로)');

update public.households set name = '실시간 가족 A2' where id = 'a4a4a4a4-0000-4000-8000-0000000000aa';
select is(pg_temp.last_payload('household:a4a4a4a4-0000-4000-8000-0000000000aa') - 'id',
  '{"table": "households", "op": "update"}'::jsonb,
  '가족 설정 변경도 자기 가족 채널로 신호');

insert into public.memos (household_id, content) values
  ('b4b4b4b4-0000-4000-8000-0000000000bb', 'B 메모');
select is(pg_temp.last_payload('household:b4b4b4b4-0000-4000-8000-0000000000bb') ->> 'table', 'memos',
  '가족 B의 변경은 가족 B 채널로');
select is((select count(*)::int from realtime.messages
           where topic = 'household:a4a4a4a4-0000-4000-8000-0000000000aa' and payload ->> 'table' = 'memos'),
  0, '가족 B의 변경은 가족 A 채널로 가지 않음');

select is((select count(*)::int from realtime.messages
           where topic = 'household:a4a4a4a4-0000-4000-8000-0000000000aa'),
  6, '가족 A 채널 신호 수: 가족 추가 1 + 구성원 추가 1 + 목록 추가·수정·삭제 3 + 가족 수정 1');

-- 초대 코드 표에는 신호를 보내지 않음
select is((select count(*)::int from realtime.messages where payload ->> 'table' = 'household_invites'),
  0, '초대 코드 변경은 신호를 보내지 않음');

-- ---------------------------------------------------------------------------
-- 3. 받기 권한 (CL S-40, S-41) (11)
-- ---------------------------------------------------------------------------
set local role authenticated;

select pg_temp.login('a4a4a4a4-0000-4000-8000-000000000001');
select ok(pg_temp.n_receive('household:a4a4a4a4-0000-4000-8000-0000000000aa') > 0,
  'A1은 가족 A 채널 신호를 받을 수 있음');
select is(pg_temp.n_receive('household:b4b4b4b4-0000-4000-8000-0000000000bb'), 0::bigint,
  'A1은 가족 B 채널 신호를 받을 수 없음');
select is(pg_temp.n_receive('household:A4A4A4A4-0000-4000-8000-0000000000AA'), 0::bigint,
  '대문자 등 다른 모양의 채널 이름은 거부');
select is(pg_temp.n_receive('household:not-a-uuid'), 0::bigint,
  'uuid가 아닌 채널 이름은 오류 없이 거부');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, payload, private)
     values ('household:a4a4a4a4-0000-4000-8000-0000000000aa', 'broadcast', 'change', '{}', true) $$,
  '42501', null, 'A1도 자기 가족 채널에 직접 보낼 수 없음');

select pg_temp.login('b4b4b4b4-0000-4000-8000-000000000001');
select is(pg_temp.n_receive('household:a4a4a4a4-0000-4000-8000-0000000000aa'), 0::bigint,
  'B1은 가족 A 채널 신호를 받을 수 없음 (S-40)');
select ok(pg_temp.n_receive('household:b4b4b4b4-0000-4000-8000-0000000000bb') > 0,
  'B1은 가족 B 채널 신호를 받을 수 있음');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, payload, private)
     values ('household:a4a4a4a4-0000-4000-8000-0000000000aa', 'broadcast', 'change', '{}', true) $$,
  '42501', null, 'B1은 가족 A 채널에 가짜 신호를 보낼 수 없음');

select pg_temp.login('c4c4c4c4-0000-4000-8000-000000000001');
select is(pg_temp.n_receive('household:a4a4a4a4-0000-4000-8000-0000000000aa'), 0::bigint,
  '가족 없는 사용자는 가족 채널 신호를 받을 수 없음');

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select is(pg_temp.n_receive('household:a4a4a4a4-0000-4000-8000-0000000000aa'), 0::bigint,
  '로그인하지 않으면(anon) 가족 채널 신호를 받을 수 없음 (S-41)');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, payload, private)
     values ('household:a4a4a4a4-0000-4000-8000-0000000000aa', 'broadcast', 'change', '{}', true) $$,
  '42501', null, 'anon은 가족 채널에 보낼 수 없음');

reset role;

select * from finish();
rollback;
