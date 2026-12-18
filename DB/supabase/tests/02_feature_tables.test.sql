-- WU-02 pgTAP: 기능 테이블 12개의 가족 격리, 권한 올리기 방지, 제약, 삭제 동작
-- 실행: npm run db:test
--
-- 사용자 (seed와 겹치지 않는 id)
--   A1: 가족 A 관리자   A2: 가족 A 부모   AC: 가족 A 아이 프로필
--   B1: 가족 B 관리자   BC: 가족 B 아이 프로필
-- 사용자 전환: request.jwt.claims의 sub를 바꾸고 role은 authenticated로 둬요.

begin;
create extension if not exists pgtap with schema extensions;

select plan(149);

-- ---------------------------------------------------------------------------
-- 준비 (postgres 권한)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('a0a0a0a0-0000-4000-8000-000000000001', 'wu02-a1@test.local'),
  ('a0a0a0a0-0000-4000-8000-000000000002', 'wu02-a2@test.local'),
  ('b0b0b0b0-0000-4000-8000-000000000001', 'wu02-b1@test.local');

insert into public.households (id, name) values
  ('a0a0a0a0-0000-4000-8000-0000000000aa', '테스트 가족 A'),
  ('b0b0b0b0-0000-4000-8000-0000000000bb', '테스트 가족 B');

insert into public.household_members (id, household_id, user_id, display_name, role) values
  ('a0a0a0a0-0000-4000-8000-00000000a001', 'a0a0a0a0-0000-4000-8000-0000000000aa',
   'a0a0a0a0-0000-4000-8000-000000000001', 'A1', 'admin'),
  ('a0a0a0a0-0000-4000-8000-00000000a002', 'a0a0a0a0-0000-4000-8000-0000000000aa',
   'a0a0a0a0-0000-4000-8000-000000000002', 'A2', 'parent'),
  ('a0a0a0a0-0000-4000-8000-00000000a003', 'a0a0a0a0-0000-4000-8000-0000000000aa',
   null, 'AC', 'child'),
  ('b0b0b0b0-0000-4000-8000-00000000b001', 'b0b0b0b0-0000-4000-8000-0000000000bb',
   'b0b0b0b0-0000-4000-8000-000000000001', 'B1', 'admin'),
  ('b0b0b0b0-0000-4000-8000-00000000b002', 'b0b0b0b0-0000-4000-8000-0000000000bb',
   null, 'BC', 'child');

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- 지금 역할(RLS 적용)로 셀 수 있는 그 가족 행 수
create function pg_temp.n_rows(p_table text, p_household uuid) returns int language plpgsql as $$
declare n int;
begin
  execute format('select count(*) from public.%I where household_id = $1', p_table)
    into n using p_household;
  return n;
end;
$$;

-- 지금 역할로 그 가족 행을 수정했을 때 바뀐 행 수
create function pg_temp.n_update(p_table text, p_column text, p_household uuid) returns int
language plpgsql as $$
declare n int;
begin
  execute format('update public.%I set %I = %I where household_id = $1', p_table, p_column, p_column)
    using p_household;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 지금 역할로 그 가족 행을 지웠을 때 지워진 행 수
create function pg_temp.n_delete(p_table text, p_household uuid) returns int language plpgsql as $$
declare n int;
begin
  execute format('delete from public.%I where household_id = $1', p_table) using p_household;
  get diagnostics n = row_count;
  return n;
end;
$$;

create temp table feature_tables (name text primary key, update_column text);
insert into feature_tables values
  ('events', 'title'), ('calendar_feeds', 'label'), ('timetable_entries', 'subject'),
  ('supplies', 'item'), ('academy_schedules', 'name'), ('chore_templates', 'title'),
  ('chore_completions', null), ('meals', 'dinner_menu'), ('list_items', 'title'),
  ('memos', 'content'), ('anniversaries', 'title'), ('photos', null);
grant select on feature_tables to authenticated, anon;

-- ---------------------------------------------------------------------------
-- 1. 가족 구성원은 자기 가족 데이터를 추가할 수 있음 (A1)  [13]
-- ---------------------------------------------------------------------------
select pg_temp.login('a0a0a0a0-0000-4000-8000-000000000001');
set local role authenticated;

select lives_ok($$ insert into public.events (household_id, member_id, title, starts_at, ends_at)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003',
          'A 일정', now(), now() + interval '1 hour') $$, '추가: events');
select lives_ok($$ insert into public.calendar_feeds (household_id, member_id, label, ical_url)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a001',
          'A 캘린더', 'https://example.test/a.ics') $$, '추가: calendar_feeds');
select lives_ok($$ insert into public.timetable_entries (household_id, member_id, weekday, period, subject)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003', 1, 1, '국어') $$,
  '추가: timetable_entries');
select lives_ok($$ insert into public.supplies (household_id, member_id, weekday, item)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003', 1, '실내화') $$,
  '추가: supplies');
select lives_ok($$ insert into public.academy_schedules (household_id, member_id, name, weekday, start_time, end_time)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003',
          '피아노', 1, '15:00', '16:00') $$, '추가: academy_schedules');
select lives_ok($$ insert into public.chore_templates (household_id, member_id, title, points)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003', '양치하기', 5) $$,
  '추가: chore_templates');
select set_config('t.tpl_a',
  (select id::text from public.chore_templates where household_id = 'a0a0a0a0-0000-4000-8000-0000000000aa'),
  true);
select lives_ok(format($$ insert into public.chore_completions (household_id, template_id, date)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', %L, current_date) $$, current_setting('t.tpl_a')),
  '추가: chore_completions');
select lives_ok($$ insert into public.meals (household_id, date, dinner_menu)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', current_date, '김치찌개') $$, '추가: meals');
select lives_ok($$ insert into public.list_items (household_id, list_type, title)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'shopping', '우유') $$, '추가: list_items');
select lives_ok($$ insert into public.memos (household_id, content)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'A 메모') $$, '추가: memos');
select lives_ok($$ insert into public.anniversaries (household_id, title, date)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', '결혼기념일', current_date + 10) $$, '추가: anniversaries');
select lives_ok($$ insert into public.photos (household_id, storage_path, width, height, size_bytes)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa',
          'a0a0a0a0-0000-4000-8000-0000000000aa/11111111-2222-4333-8444-555555555555.jpg',
          800, 600, 100000) $$, '추가: photos');

select pg_temp.login('b0b0b0b0-0000-4000-8000-000000000001');
select lives_ok($$ insert into public.events (household_id, title, starts_at, ends_at)
  values ('b0b0b0b0-0000-4000-8000-0000000000bb', 'B 일정', now(), now()) $$,
  '추가: B1도 자기 가족 일정 추가 가능');

-- ---------------------------------------------------------------------------
-- 2. 같은 가족의 다른 부모(A2)는 모두 조회 가능  [12]
-- ---------------------------------------------------------------------------
select pg_temp.login('a0a0a0a0-0000-4000-8000-000000000002');
select is(pg_temp.n_rows(name, 'a0a0a0a0-0000-4000-8000-0000000000aa'), 1,
          '같은 가족: A2가 ' || name || ' 조회 가능')
from feature_tables order by name;

-- ---------------------------------------------------------------------------
-- 3. 다른 가족(B1)은 가족 A 데이터를 조회·추가·수정·삭제할 수 없음
-- ---------------------------------------------------------------------------
select pg_temp.login('b0b0b0b0-0000-4000-8000-000000000001');

-- 조회 [12]
select is(pg_temp.n_rows(name, 'a0a0a0a0-0000-4000-8000-0000000000aa'), 0,
          '격리(조회): B1은 가족 A의 ' || name || ' 조회 불가')
from feature_tables order by name;

-- 추가 [12]
select throws_ok($$ insert into public.events (household_id, title, starts_at, ends_at)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', '침입', now(), now()) $$,
  '42501', null, '격리(추가): events');
select throws_ok($$ insert into public.calendar_feeds (household_id, member_id, label, ical_url)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a001',
          '침입', 'https://example.test/x.ics') $$,
  '42501', null, '격리(추가): calendar_feeds');
select throws_ok($$ insert into public.timetable_entries (household_id, member_id, weekday, period, subject)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003', 2, 1, '침입') $$,
  '42501', null, '격리(추가): timetable_entries');
select throws_ok($$ insert into public.supplies (household_id, member_id, weekday, item)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003', 2, '침입') $$,
  '42501', null, '격리(추가): supplies');
select throws_ok($$ insert into public.academy_schedules (household_id, member_id, name, weekday, start_time, end_time)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003',
          '침입', 2, '15:00', '16:00') $$,
  '42501', null, '격리(추가): academy_schedules');
select throws_ok($$ insert into public.chore_templates (household_id, member_id, title)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003', '침입') $$,
  '42501', null, '격리(추가): chore_templates');
-- 템플릿이 안 보여서 트리거가 먼저 거부해요
select throws_ok(format($$ insert into public.chore_completions (household_id, template_id, date)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', %L, current_date + 1) $$, current_setting('t.tpl_a')),
  '23503', 'chore template not found', '격리(추가): chore_completions');
select throws_ok($$ insert into public.meals (household_id, date, dinner_menu)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', current_date + 1, '침입') $$,
  '42501', null, '격리(추가): meals');
select throws_ok($$ insert into public.list_items (household_id, list_type, title)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'todo', '침입') $$,
  '42501', null, '격리(추가): list_items');
select throws_ok($$ insert into public.memos (household_id, content)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', '침입') $$,
  '42501', null, '격리(추가): memos');
select throws_ok($$ insert into public.anniversaries (household_id, title, date)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', '침입', current_date) $$,
  '42501', null, '격리(추가): anniversaries');
select throws_ok($$ insert into public.photos (household_id, storage_path, width, height, size_bytes)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa',
          'a0a0a0a0-0000-4000-8000-0000000000aa/99999999-2222-4333-8444-555555555555.png', 1, 1, 1) $$,
  '42501', null, '격리(추가): photos');

-- 수정 [12]
select is(pg_temp.n_update(name, update_column, 'a0a0a0a0-0000-4000-8000-0000000000aa'), 0,
          '격리(수정): B1의 가족 A ' || name || ' 수정이 0행')
from feature_tables where update_column is not null order by name;
select throws_ok($$ update public.chore_completions set date = date $$,
  '42501', null, '수정 권한 없음: chore_completions (체크·취소만)');
select throws_ok($$ update public.photos set width = width $$,
  '42501', null, '수정 권한 없음: photos (등록·삭제만)');

-- 삭제 [12]
select is(pg_temp.n_delete(name, 'a0a0a0a0-0000-4000-8000-0000000000aa'), 0,
          '격리(삭제): B1의 가족 A ' || name || ' 삭제가 0행')
from feature_tables order by name;

-- 권한 올리기: 자기 행의 household_id를 가족 A로 바꾸기 [10]
select throws_ok(
  format('update public.%I set household_id = %L', name, 'a0a0a0a0-0000-4000-8000-0000000000aa'),
  '42501', null, '권한 올리기: ' || name || '.household_id 수정 불가')
from feature_tables where update_column is not null order by name;

-- 자기 가족 행에 다른 가족 구성원·템플릿 연결 [8]
select throws_ok($$ insert into public.events (household_id, member_id, title, starts_at, ends_at)
  values ('b0b0b0b0-0000-4000-8000-0000000000bb', 'a0a0a0a0-0000-4000-8000-00000000a003', 'x', now(), now()) $$,
  '23503', null, '다른 가족 구성원 연결 불가: events');
select throws_ok($$ insert into public.calendar_feeds (household_id, member_id, label, ical_url)
  values ('b0b0b0b0-0000-4000-8000-0000000000bb', 'a0a0a0a0-0000-4000-8000-00000000a001',
          'x', 'https://example.test/b.ics') $$,
  '23503', null, '다른 가족 구성원 연결 불가: calendar_feeds');
select throws_ok($$ insert into public.timetable_entries (household_id, member_id, weekday, period, subject)
  values ('b0b0b0b0-0000-4000-8000-0000000000bb', 'a0a0a0a0-0000-4000-8000-00000000a003', 1, 1, 'x') $$,
  '23503', null, '다른 가족 구성원 연결 불가: timetable_entries');
select throws_ok($$ insert into public.supplies (household_id, member_id, weekday, item)
  values ('b0b0b0b0-0000-4000-8000-0000000000bb', 'a0a0a0a0-0000-4000-8000-00000000a003', 1, 'x') $$,
  '23503', null, '다른 가족 구성원 연결 불가: supplies');
select throws_ok($$ insert into public.academy_schedules (household_id, member_id, name, weekday, start_time, end_time)
  values ('b0b0b0b0-0000-4000-8000-0000000000bb', 'a0a0a0a0-0000-4000-8000-00000000a003',
          'x', 1, '15:00', '16:00') $$,
  '23503', null, '다른 가족 구성원 연결 불가: academy_schedules');
select throws_ok($$ insert into public.chore_templates (household_id, member_id, title)
  values ('b0b0b0b0-0000-4000-8000-0000000000bb', 'a0a0a0a0-0000-4000-8000-00000000a003', 'x') $$,
  '23503', null, '다른 가족 구성원 연결 불가: chore_templates');
select throws_ok(format($$ insert into public.chore_completions (household_id, template_id, date)
  values ('b0b0b0b0-0000-4000-8000-0000000000bb', %L, current_date) $$, current_setting('t.tpl_a')),
  '23503', null, '다른 가족 템플릿 연결 불가: chore_completions');
select throws_ok($$ update public.events set member_id = 'a0a0a0a0-0000-4000-8000-00000000a003'
  where household_id = 'b0b0b0b0-0000-4000-8000-0000000000bb' $$,
  '23503', null, '다른 가족 구성원 연결 불가: events.member_id 수정');

-- ---------------------------------------------------------------------------
-- 4. 가족 A 데이터가 그대로인지 (postgres로 확인)  [12]
-- ---------------------------------------------------------------------------
reset role;
select is(pg_temp.n_rows(name, 'a0a0a0a0-0000-4000-8000-0000000000aa'), 1,
          '격리 후 확인: 가족 A ' || name || ' 행이 그대로 1개')
from feature_tables order by name;

-- ---------------------------------------------------------------------------
-- 5. 작성자 자동 기록, 할 일 포인트, 사진 경로, 값 제약, anon
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('a0a0a0a0-0000-4000-8000-000000000002');

-- 작성자 [2]
insert into public.memos (household_id, content) values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'A2 메모');
select is(
  (select author_member_id from public.memos where content = 'A2 메모'),
  'a0a0a0a0-0000-4000-8000-00000000a002'::uuid, '작성자: 메모 작성자는 로그인한 구성원(A2)으로 자동 기록');
select throws_ok($$ insert into public.memos (household_id, content, author_member_id)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', '위조', 'a0a0a0a0-0000-4000-8000-00000000a001') $$,
  '42501', null, '작성자: 작성자를 직접 넣을 수 없음(위조 방지)');

-- 할 일 완료 [4]
select is(
  (select row(member_id, points, completed_by)::text from public.chore_completions
    where template_id = current_setting('t.tpl_a')::uuid),
  row('a0a0a0a0-0000-4000-8000-00000000a003'::uuid, 5, 'a0a0a0a0-0000-4000-8000-00000000a001'::uuid)::text,
  '할 일 완료: 아이·포인트는 템플릿에서, 체크한 사람(A1)은 자동 기록');
select throws_ok(format($$ insert into public.chore_completions (household_id, template_id, date)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', %L, current_date) $$, current_setting('t.tpl_a')),
  '23505', null, '할 일 완료: 같은 날 같은 할 일은 한 번만');
select throws_ok(format($$ insert into public.chore_completions (household_id, template_id, date, points)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', %L, current_date + 1, 100) $$, current_setting('t.tpl_a')),
  '42501', null, '할 일 완료: 포인트를 직접 넣을 수 없음');
select is(
  (select uploaded_by from public.photos where household_id = 'a0a0a0a0-0000-4000-8000-0000000000aa'),
  'a0a0a0a0-0000-4000-8000-00000000a001'::uuid, '사진: 올린 사람(A1)이 자동 기록');

-- 사진 경로 [2]
select throws_ok($$ insert into public.photos (household_id, storage_path, width, height, size_bytes)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa',
          'b0b0b0b0-0000-4000-8000-0000000000bb/11111111-2222-4333-8444-555555555555.jpg', 1, 1, 1) $$,
  '23514', null, '사진: 다른 가족 폴더 경로는 등록 불가');
select throws_ok($$ insert into public.photos (household_id, storage_path, width, height, size_bytes)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa',
          'a0a0a0a0-0000-4000-8000-0000000000aa/../b0b0b0b0-0000-4000-8000-0000000000bb/x.jpg', 1, 1, 1) $$,
  '23514', null, '사진: 경로 조작(../) 불가');

-- 값 제약 [10]
select throws_ok(format($$ insert into public.events (household_id, title, starts_at, ends_at)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', %L, now(), now()) $$, repeat('가', 101)),
  '23514', null, '제약: 일정 제목 100자 초과 거부');
select throws_ok($$ insert into public.events (household_id, title, starts_at, ends_at)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', '거꾸로', now(), now() - interval '1 minute') $$,
  '23514', null, '제약: 끝나는 시간이 시작보다 빠르면 거부');
select throws_ok($$ insert into public.supplies (household_id, member_id, weekday, date, item)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003', 1, current_date, '둘 다') $$,
  '23514', null, '제약: 준비물은 요일과 날짜 중 하나만');
select throws_ok($$ insert into public.timetable_entries (household_id, member_id, weekday, period, subject)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003', 8, 1, '요일') $$,
  '23514', null, '제약: 요일은 1~7');
select throws_ok($$ insert into public.list_items (household_id, list_type, title)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'other', '종류') $$,
  '23514', null, '제약: 목록 종류는 shopping·todo만');
select throws_ok(format($$ insert into public.memos (household_id, content)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', %L) $$, repeat('가', 501)),
  '23514', null, '제약: 메모 500자 초과 거부');
select throws_ok($$ insert into public.calendar_feeds (household_id, member_id, label, ical_url)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a001',
          'http', 'http://example.test/a.ics') $$,
  '23514', null, '제약: iCal 주소는 https만');
select throws_ok($$ insert into public.meals (household_id, date, dinner_menu)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', current_date, '두 번째') $$,
  '23505', null, '제약: 저녁 메뉴는 가족당 하루 하나');
select throws_ok($$ insert into public.chore_templates (household_id, member_id, title, weekdays)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa', 'a0a0a0a0-0000-4000-8000-00000000a003', '요일', '{0}') $$,
  '23514', null, '제약: 할 일 요일은 1~7');
select throws_ok($$ insert into public.photos (household_id, storage_path, width, height, size_bytes)
  values ('a0a0a0a0-0000-4000-8000-0000000000aa',
          'a0a0a0a0-0000-4000-8000-0000000000aa/22222222-2222-4333-8444-555555555555.jpg', 1, 1, 5242881) $$,
  '23514', null, '제약: 사진 5MB 초과 거부');

-- anon [12]
reset role;
set local role anon;
select pg_temp.login(null);
select throws_ok(format('select * from public.%I', name), '42501', null, 'anon: ' || name || ' 조회 불가')
from feature_tables order by name;

-- ---------------------------------------------------------------------------
-- 6. 삭제 동작 (postgres)  [16]
-- ---------------------------------------------------------------------------
reset role;

-- 템플릿을 지워도 받은 포인트는 남음
delete from public.chore_templates where id = current_setting('t.tpl_a')::uuid;
select is(
  (select count(*)::int from public.chore_completions
    where household_id = 'a0a0a0a0-0000-4000-8000-0000000000aa' and template_id is null and points = 5),
  1, '삭제: 할 일 템플릿을 지워도 완료 기록(포인트)은 남음');

-- 아이 프로필 삭제: 그 아이 데이터는 지워지고, 일정은 가족 전체 일정으로 남음
delete from public.household_members where id = 'a0a0a0a0-0000-4000-8000-00000000a003';
select is(
  (select count(*)::int from public.chore_completions
    where household_id = 'a0a0a0a0-0000-4000-8000-0000000000aa'),
  0, '삭제: 아이를 지우면 그 아이 할 일 기록도 지워짐');
select is(
  (select count(*)::int from public.events
    where household_id = 'a0a0a0a0-0000-4000-8000-0000000000aa' and member_id is null),
  1, '삭제: 아이를 지워도 일정은 가족 전체 일정으로 남음');

-- 부모 구성원 삭제: 메모 작성자는 null("탈퇴한 구성원")
delete from public.household_members where id = 'a0a0a0a0-0000-4000-8000-00000000a002';
select is(
  (select count(*)::int from public.memos where content = 'A2 메모' and author_member_id is null),
  1, '삭제: 작성자가 사라지면 메모는 남고 작성자는 비워짐');

-- 가족 삭제: 모든 기능 테이블에서 가족 A 행이 사라짐 (TS §6.5 cascade)
delete from public.households where id = 'a0a0a0a0-0000-4000-8000-0000000000aa';
select is(pg_temp.n_rows(name, 'a0a0a0a0-0000-4000-8000-0000000000aa'), 0,
          '가족 삭제: ' || name || '에 가족 A 행이 남지 않음')
from feature_tables order by name;

select * from finish();
rollback;
