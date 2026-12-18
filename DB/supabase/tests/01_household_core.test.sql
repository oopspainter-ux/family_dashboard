-- WU-01 pgTAP: 가족·구성원·초대 격리와 RPC
-- 실행: npm run db:test
--
-- 사용자
--   A1: 가족 A 관리자(admin)   A2: 가족 A 부모(parent, 초대로 합류)
--   B1: 가족 B 관리자          C : 아직 가족 없음(초대 거부 확인용)
-- 사용자 전환: request.jwt.claims의 sub를 바꾸고 role은 authenticated로 둬요.

begin;
create extension if not exists pgtap with schema extensions;

select plan(50);

-- ---------------------------------------------------------------------------
-- 준비 (postgres 권한)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a1@test.local', '{"display_name":"엄마"}'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'a2@test.local', '{}'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'b1@test.local', '{}'),
  ('cccccccc-0000-0000-0000-000000000001', 'c@test.local', '{}');

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- ---------------------------------------------------------------------------
-- create_household
-- ---------------------------------------------------------------------------
select pg_temp.login('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select set_config('t.hh_a', public.create_household('  가족 A  ')::text, true);

select pg_temp.login('bbbbbbbb-0000-0000-0000-000000000001');
select set_config('t.hh_b', public.create_household('가족 B')::text, true);

reset role;
select is(
  (select name from public.households where id = current_setting('t.hh_a')::uuid),
  '가족 A', 'create_household: 가족이 만들어지고 이름 앞뒤 공백이 지워짐');
select is(
  (select role from public.household_members
    where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  'admin', 'create_household: 만든 사람은 admin');
select is(
  (select display_name from public.household_members
    where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  '엄마', 'create_household: 가입 메타데이터의 display_name 사용');

select pg_temp.login('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.create_household('두 번째 가족') $$,
  'P0001', 'already in a household', 'create_household: 이미 가족이 있으면 거부');

select pg_temp.login('cccccccc-0000-0000-0000-000000000001');
select throws_ok(
  $$ select public.create_household('   ') $$,
  '22023', 'invalid household name', 'create_household: 빈 이름 거부');
select throws_ok(
  format('select public.create_household(%L)', repeat('가', 51)),
  '22023', 'invalid household name', 'create_household: 50자 초과 거부');

-- ---------------------------------------------------------------------------
-- create_invite / join_household
-- ---------------------------------------------------------------------------
select pg_temp.login('aaaaaaaa-0000-0000-0000-000000000001');
select set_config('t.code1', public.create_invite(), true);

select matches(
  current_setting('t.code1'), '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{12}$',
  'create_invite: 12자, 헷갈리는 글자(0 O 1 I L) 없음');

select pg_temp.login('aaaaaaaa-0000-0000-0000-000000000002');
select is(
  public.join_household(lower(current_setting('t.code1'))),
  current_setting('t.hh_a')::uuid,
  'join_household: 소문자로 넣어도 합류, 가족 A id 반환');

reset role;
select is(
  (select role from public.household_members
    where user_id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  'parent', 'join_household: parent로 등록');
select is(
  (select display_name from public.household_members
    where user_id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  '보호자', 'join_household: 메타데이터가 없으면 기본 이름');
select is(
  (select count(*)::int from public.household_invites where code_hash = current_setting('t.code1')),
  0, '초대 코드: 원래 코드는 DB에 없음');
select ok(
  (select used_at is not null and used_by = 'aaaaaaaa-0000-0000-0000-000000000002'
     from public.household_invites
    where code_hash = encode(extensions.digest(current_setting('t.code1'), 'sha256'), 'hex')),
  '초대 코드: 해시로 저장되고 사용 처리됨');
select ok(
  (select expires_at between now() + interval '47 hours 59 minutes' and now() + interval '48 hours 1 minute'
     from public.household_invites
    where code_hash = encode(extensions.digest(current_setting('t.code1'), 'sha256'), 'hex')),
  '초대 코드: 기본 48시간 뒤 만료');

set local role authenticated;
select pg_temp.login('cccccccc-0000-0000-0000-000000000001');
select throws_ok(
  format('select public.join_household(%L)', current_setting('t.code1')),
  'P0001', 'invite code already used', 'join_household: 이미 쓴 코드 재사용 거부');

select throws_ok(
  $$ select public.join_household('ZZZZZZZZZZZZ') $$,
  'P0001', 'invalid invite code', 'join_household: 없는 코드 거부');

select throws_ok(
  $$ select public.join_household('ABC') $$,
  'P0001', 'invalid invite code', 'join_household: 너무 짧은 코드 거부');

-- 만료된 코드
select pg_temp.login('aaaaaaaa-0000-0000-0000-000000000001');
select set_config('t.code2', public.create_invite(), true);
reset role;
update public.household_invites
   set expires_at = now() - interval '1 second'
 where code_hash = encode(extensions.digest(current_setting('t.code2'), 'sha256'), 'hex');
set local role authenticated;
select pg_temp.login('cccccccc-0000-0000-0000-000000000001');
select throws_ok(
  format('select public.join_household(%L)', current_setting('t.code2')),
  'P0001', 'invite code expired', 'join_household: 만료된 코드 거부');

-- 이미 가족이 있는 사용자는 합류 불가
select pg_temp.login('aaaaaaaa-0000-0000-0000-000000000001');
select set_config('t.code3', public.create_invite(), true);
select pg_temp.login('bbbbbbbb-0000-0000-0000-000000000001');
select throws_ok(
  format('select public.join_household(%L)', current_setting('t.code3')),
  'P0001', 'already in a household', 'join_household: 다른 가족 구성원은 합류 거부');

-- 비관리자의 초대 발급 거부
select pg_temp.login('aaaaaaaa-0000-0000-0000-000000000002');
select throws_ok(
  $$ select public.create_invite() $$,
  '42501', 'only household admin can create invites', 'create_invite: 부모(parent)는 발급 불가');
select pg_temp.login('cccccccc-0000-0000-0000-000000000001');
select throws_ok(
  $$ select public.create_invite() $$,
  '42501', 'only household admin can create invites', 'create_invite: 가족 없는 사용자는 발급 불가');

-- ---------------------------------------------------------------------------
-- 가족 사이 격리 (B1이 가족 A에 접근)
-- ---------------------------------------------------------------------------
select pg_temp.login('bbbbbbbb-0000-0000-0000-000000000001');
select is(
  (select count(*)::int from public.households where id = current_setting('t.hh_a')::uuid),
  0, '격리: B1은 가족 A를 조회할 수 없음');
select is(
  (select count(*)::int from public.household_members where household_id = current_setting('t.hh_a')::uuid),
  0, '격리: B1은 가족 A 구성원을 조회할 수 없음');
select is(
  (select count(*)::int from public.households), 1, '격리: B1에게는 자기 가족만 보임');

update public.households set name = '해킹' where id = current_setting('t.hh_a')::uuid;
update public.household_members set display_name = '해킹'
 where household_id = current_setting('t.hh_a')::uuid;
delete from public.household_members where household_id = current_setting('t.hh_a')::uuid;

select throws_ok(
  format($$ insert into public.household_members (household_id, display_name, role)
            values (%L, '침입', 'child') $$, current_setting('t.hh_a')),
  '42501', null, '격리: B1은 가족 A에 구성원을 추가할 수 없음');

reset role;
select is(
  (select name from public.households where id = current_setting('t.hh_a')::uuid),
  '가족 A', '격리: B1의 가족 A 이름 수정이 반영되지 않음');
select is(
  (select count(*)::int from public.household_members
    where household_id = current_setting('t.hh_a')::uuid and display_name <> '해킹'),
  2, '격리: B1의 가족 A 구성원 수정·삭제가 반영되지 않음');

-- ---------------------------------------------------------------------------
-- 권한 올리기 방지와 가족 안의 역할 구분
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('aaaaaaaa-0000-0000-0000-000000000002');
select throws_ok(
  $$ update public.household_members set role = 'admin'
      where user_id = 'aaaaaaaa-0000-0000-0000-000000000002' $$,
  '42501', null, '권한 올리기: 부모가 자기 role을 admin으로 못 바꿈');
select throws_ok(
  format($$ update public.household_members set household_id = %L
             where user_id = 'aaaaaaaa-0000-0000-0000-000000000002' $$, current_setting('t.hh_b')),
  '42501', null, '권한 올리기: 자기 household_id를 다른 가족으로 못 바꿈');
select throws_ok(
  $$ update public.household_members set user_id = 'cccccccc-0000-0000-0000-000000000001'
      where user_id = 'aaaaaaaa-0000-0000-0000-000000000002' $$,
  '42501', null, '권한 올리기: user_id를 못 바꿈');
select throws_ok(
  format($$ insert into public.household_members (household_id, user_id, display_name, role)
            values (%L, 'cccccccc-0000-0000-0000-000000000001', '침입', 'admin') $$, current_setting('t.hh_a')),
  '42501', null, '권한 올리기: 계정이 있는 구성원을 직접 추가할 수 없음');
select throws_ok(
  format($$ insert into public.household_members (household_id, display_name, role)
            values (%L, '아이', 'child') $$, current_setting('t.hh_a')),
  '42501', null, '역할: 부모(parent)는 아이 프로필을 추가할 수 없음');

update public.household_members set display_name = '아빠'
 where user_id = 'aaaaaaaa-0000-0000-0000-000000000002';
update public.households set name = '부모가 바꿈' where id = current_setting('t.hh_a')::uuid;
-- 부모가 관리자 행 수정·삭제 시도
update public.household_members set display_name = '바뀜'
 where user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
delete from public.household_members where user_id = 'aaaaaaaa-0000-0000-0000-000000000001';

reset role;
select is(
  (select display_name from public.household_members
    where user_id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  '아빠', '역할: 부모는 자기 이름을 바꿀 수 있음');
select is(
  (select name from public.households where id = current_setting('t.hh_a')::uuid),
  '가족 A', '역할: 부모는 가족 설정을 바꿀 수 없음');
select is(
  (select display_name from public.household_members
    where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  '엄마', '역할: 부모는 관리자 행을 수정·삭제할 수 없음');

set local role authenticated;
select pg_temp.login('aaaaaaaa-0000-0000-0000-000000000001');
update public.households set name = '우리 가족', recycling_weekdays = '{2,5}'
 where id = current_setting('t.hh_a')::uuid;
select lives_ok(
  format($$ insert into public.household_members (household_id, display_name, role, school_name)
            values (%L, '첫째', 'child', '테스트초등학교') $$, current_setting('t.hh_a')),
  '관리자: 아이 프로필(학교 포함)을 추가할 수 있음');
delete from public.household_members where user_id = 'aaaaaaaa-0000-0000-0000-000000000001';

reset role;
select is(
  (select name from public.households where id = current_setting('t.hh_a')::uuid),
  '우리 가족', '관리자: 가족 설정을 바꿀 수 있음');
select is(
  (select count(*)::int from public.household_members
    where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  1, '관리자: 자기 자신의 구성원 행은 지울 수 없음');

set local role authenticated;
delete from public.household_members
 where household_id = current_setting('t.hh_a')::uuid and display_name = '첫째';
reset role;
select is(
  (select count(*)::int from public.household_members
    where household_id = current_setting('t.hh_a')::uuid and role = 'child'),
  0, '관리자: 아이 프로필을 지울 수 있음');

-- ---------------------------------------------------------------------------
-- 초대 테이블 직접 접근, anon, private 스키마
-- ---------------------------------------------------------------------------
set local role authenticated;
select throws_ok(
  $$ select * from public.household_invites $$,
  '42501', null, '초대 테이블: 관리자도 직접 조회 불가 (RPC로만)');
select throws_ok(
  $$ select private.default_display_name('aaaaaaaa-0000-0000-0000-000000000001', 'x') $$,
  '42501', null, 'private: 내부 함수는 authenticated가 직접 실행 불가');

reset role;
set local role anon;
select pg_temp.login(null);
select throws_ok($$ select * from public.households $$, '42501', null, 'anon: households 조회 불가');
select throws_ok($$ select * from public.household_members $$, '42501', null, 'anon: household_members 조회 불가');
select throws_ok($$ select public.create_household('익명') $$, '42501', null, 'anon: create_household 실행 불가');
select throws_ok($$ select public.join_household('ABCDEFGHJK') $$, '42501', null, 'anon: join_household 실행 불가');
select throws_ok(
  format('select private.is_household_member(%L)', current_setting('t.hh_a')),
  '42501', null, 'anon: private 함수 실행 불가');

-- ---------------------------------------------------------------------------
-- 전체 점검 (CL S-10, S-17, S-18, S-12)
-- ---------------------------------------------------------------------------
reset role;
select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0, 'S-10: public 스키마의 모든 테이블에 RLS가 켜져 있음');

select is(
  (select count(*)::int
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  0, 'S-18: 모든 security definer 함수의 search_path가 고정됨');

select set_eq(
  $$ select p.proname::text
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and has_function_privilege('authenticated', p.oid, 'execute') $$,
  array['create_household', 'create_invite', 'join_household'],
  'S-17: authenticated가 실행할 수 있는 public 함수는 3개뿐');

select is(
  (select count(*)::int
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and has_function_privilege('anon', p.oid, 'execute')),
  0, 'S-17: anon은 public·private 함수를 실행할 수 없음');

select is(
  (select count(*)::int from pg_tables t
    where t.schemaname = 'public'
      and has_table_privilege('anon', format('%I.%I', t.schemaname, t.tablename),
                              'select, insert, update, delete')),
  0, 'S-12: anon은 public 테이블 권한이 없음');

select * from finish();
rollback;
