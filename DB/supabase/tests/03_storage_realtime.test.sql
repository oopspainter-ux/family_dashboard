-- WU-03 pgTAP: 사진 버킷 설정, storage.objects 가족 격리, Realtime 발행 대상
-- 실행: npm run db:test
--
-- 사용자 (seed·다른 테스트와 겹치지 않는 id)
--   A1: 가족 A 관리자   A2: 가족 A 부모   B1: 가족 B 관리자   N: 가족 없는 사용자
-- 사용자 전환: request.jwt.claims의 sub를 바꾸고 role은 authenticated로 둬요.
-- storage.objects는 SQL 직접 삭제를 트리거(storage.protect_delete)가 막아요.
-- Storage API처럼 storage.allow_delete_query를 켜고 RLS만 검사해요.

begin;
create extension if not exists pgtap with schema extensions;

select plan(42);

-- ---------------------------------------------------------------------------
-- 준비 (postgres 권한)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('a3a3a3a3-0000-4000-8000-000000000001', 'wu03-a1@test.local'),
  ('a3a3a3a3-0000-4000-8000-000000000002', 'wu03-a2@test.local'),
  ('b3b3b3b3-0000-4000-8000-000000000001', 'wu03-b1@test.local'),
  ('c3c3c3c3-0000-4000-8000-000000000001', 'wu03-n@test.local');

insert into public.households (id, name) values
  ('a3a3a3a3-0000-4000-8000-0000000000aa', '저장소 가족 A'),
  ('b3b3b3b3-0000-4000-8000-0000000000bb', '저장소 가족 B');

insert into public.household_members (household_id, user_id, display_name, role) values
  ('a3a3a3a3-0000-4000-8000-0000000000aa', 'a3a3a3a3-0000-4000-8000-000000000001', 'A1', 'admin'),
  ('a3a3a3a3-0000-4000-8000-0000000000aa', 'a3a3a3a3-0000-4000-8000-000000000002', 'A2', 'parent'),
  ('b3b3b3b3-0000-4000-8000-0000000000bb', 'b3b3b3b3-0000-4000-8000-000000000001', 'B1', 'admin');

-- 각 가족 폴더에 파일 2개씩 (Storage API가 만드는 행과 같은 모양)
insert into storage.objects (bucket_id, name) values
  ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/11111111-1111-4111-8111-111111111111.jpg'),
  ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/22222222-2222-4222-8222-222222222222.png'),
  ('family-photos', 'b3b3b3b3-0000-4000-8000-0000000000bb/33333333-3333-4333-8333-333333333333.jpg'),
  ('family-photos', 'b3b3b3b3-0000-4000-8000-0000000000bb/44444444-4444-4444-8444-444444444444.webp');

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- 지금 역할로 보이는 family-photos 파일 수 (폴더 접두어로 거름)
create function pg_temp.n_visible(p_prefix text) returns bigint language sql as $$
  select count(*) from storage.objects
  where bucket_id = 'family-photos' and name like p_prefix || '%';
$$;

-- 지금 역할로 수정(덮어쓰기)·삭제된 행 수
create function pg_temp.n_update(p_name text) returns bigint language plpgsql as $$
declare n bigint;
begin
  update storage.objects set metadata = '{"overwritten": true}'::jsonb
  where bucket_id = 'family-photos' and name = p_name;
  get diagnostics n = row_count;
  return n;
end;
$$;

create function pg_temp.n_delete(p_name text) returns bigint language plpgsql as $$
declare n bigint;
begin
  delete from storage.objects where bucket_id = 'family-photos' and name = p_name;
  get diagnostics n = row_count;
  return n;
end;
$$;

grant execute on all functions in schema pg_temp to authenticated, anon;

select set_config('storage.allow_delete_query', 'true', true);

-- ---------------------------------------------------------------------------
-- 1. 버킷 설정 (5)
-- ---------------------------------------------------------------------------
select is((select count(*) from storage.buckets where id = 'family-photos'), 1::bigint,
  '버킷 family-photos가 있음');
select is((select public from storage.buckets where id = 'family-photos'), false,
  '버킷이 비공개 (S-30)');
select is((select file_size_limit from storage.buckets where id = 'family-photos'), 5242880::bigint,
  '한 장 최대 5MB');
select set_eq(
  $$ select unnest(allowed_mime_types) from storage.buckets where id = 'family-photos' $$,
  array['image/jpeg', 'image/png', 'image/webp'],
  '허용 형식은 JPEG·PNG·WebP뿐 (SVG·HTML 없음, S-34)');
select is((select count(*) from storage.buckets where public), 0::bigint,
  '공개 버킷이 하나도 없음');

-- ---------------------------------------------------------------------------
-- 2. 정책과 함수 권한 (6)
-- ---------------------------------------------------------------------------
select policies_are('storage', 'objects',
  array['family_photos_select', 'family_photos_insert', 'family_photos_delete'],
  'storage.objects 정책은 조회·올리기·삭제 3개뿐 (덮어쓰기 정책 없음)');
select policy_roles_are('storage', 'objects', 'family_photos_select', array['authenticated'],
  '조회 정책은 authenticated만');
select policy_roles_are('storage', 'objects', 'family_photos_insert', array['authenticated'],
  '올리기 정책은 authenticated만');
select policy_roles_are('storage', 'objects', 'family_photos_delete', array['authenticated'],
  '삭제 정책은 authenticated만');
select ok(not has_function_privilege('anon', 'private.can_access_photo_path(text)', 'execute'),
  'anon은 경로 확인 함수를 실행할 수 없음');
select ok(not has_function_privilege('anon', 'private.can_upload_photo_path(text)', 'execute'),
  'anon은 올리기 경로 확인 함수를 실행할 수 없음');

-- ---------------------------------------------------------------------------
-- 3. Realtime 발행 대상 (2)
-- ---------------------------------------------------------------------------
select set_eq(
  $$ select schemaname || '.' || tablename from pg_publication_tables
     where pubname = 'supabase_realtime' $$,
  array[
    'public.households', 'public.household_members',
    'public.events', 'public.calendar_feeds', 'public.timetable_entries', 'public.supplies',
    'public.academy_schedules', 'public.chore_templates', 'public.chore_completions',
    'public.meals', 'public.list_items', 'public.memos', 'public.anniversaries', 'public.photos'
  ],
  'supabase_realtime 발행 대상은 가족 데이터 테이블 14개');
select ok(
  not exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime' and tablename = 'household_invites'),
  '초대 코드 표는 발행하지 않음');

-- ---------------------------------------------------------------------------
-- 4. 가족 A 관리자 (A1) (14)
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('a3a3a3a3-0000-4000-8000-000000000001');

select is(pg_temp.n_visible('a3a3a3a3-0000-4000-8000-0000000000aa/'), 2::bigint,
  'A1은 자기 가족 파일 2개를 볼 수 있음');
select is(pg_temp.n_visible('b3b3b3b3-0000-4000-8000-0000000000bb/'), 0::bigint,
  'A1은 가족 B 파일을 볼 수 없음 (S-31 조회·목록)');
select is(pg_temp.n_visible(''), 2::bigint,
  'A1에게 보이는 파일은 자기 가족 것뿐');

select lives_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/55555555-5555-4555-8555-555555555555.webp')
$$, 'A1은 자기 가족 폴더에 올릴 수 있음');

select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'b3b3b3b3-0000-4000-8000-0000000000bb/66666666-6666-4666-8666-666666666666.jpg')
$$, '42501', null, 'A1은 가족 B 폴더에 올릴 수 없음 (S-32)');

select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'not-a-uuid/66666666-6666-4666-8666-666666666666.jpg')
$$, '42501', null, '첫 폴더가 가족 id 모양이 아니면 거부 (형 변환 오류 없이)');

select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', '66666666-6666-4666-8666-666666666666.jpg')
$$, '42501', null, '폴더 없이 버킷 맨 위에 올리기 거부');

select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/photo.jpg')
$$, '42501', null, '파일 이름이 uuid가 아니면 거부');

select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/66666666-6666-4666-8666-666666666666.svg')
$$, '42501', null, '확장자가 jpg·png·webp가 아니면 거부');

select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/sub/66666666-6666-4666-8666-666666666666.jpg')
$$, '42501', null, '하위 폴더에 올리기 거부');

select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'A3A3A3A3-0000-4000-8000-0000000000AA/66666666-6666-4666-8666-666666666666.jpg')
$$, '42501', null, '대문자 경로 거부 (photos.storage_path 규칙과 같게)');

select is(pg_temp.n_update('a3a3a3a3-0000-4000-8000-0000000000aa/11111111-1111-4111-8111-111111111111.jpg'),
  0::bigint, '자기 가족 파일도 덮어쓰기(수정) 불가');
select is(pg_temp.n_delete('b3b3b3b3-0000-4000-8000-0000000000bb/33333333-3333-4333-8333-333333333333.jpg'),
  0::bigint, 'A1은 가족 B 파일을 삭제할 수 없음 (S-31 삭제)');
select is(pg_temp.n_delete('a3a3a3a3-0000-4000-8000-0000000000aa/22222222-2222-4222-8222-222222222222.png'),
  1::bigint, 'A1은 자기 가족 파일을 삭제할 수 있음');

-- ---------------------------------------------------------------------------
-- 5. 가족 A 부모 (A2) (2)
-- ---------------------------------------------------------------------------
select pg_temp.login('a3a3a3a3-0000-4000-8000-000000000002');

select is(pg_temp.n_visible(''), 2::bigint,
  'A2(부모)도 가족 A 파일만 볼 수 있음');
select lives_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/77777777-7777-4777-8777-777777777777.jpg')
$$, 'A2(부모)도 가족 폴더에 올릴 수 있음');

-- ---------------------------------------------------------------------------
-- 6. 가족 B 관리자 (B1): 가족 A 파일 공격 (6)
-- ---------------------------------------------------------------------------
select pg_temp.login('b3b3b3b3-0000-4000-8000-000000000001');

select is(pg_temp.n_visible('a3a3a3a3-0000-4000-8000-0000000000aa/'), 0::bigint,
  'B1은 가족 A 파일을 볼 수 없음 (S-31 조회·목록·다운로드)');
select is(pg_temp.n_visible(''), 2::bigint,
  'B1에게는 가족 B 파일 2개만 보임');
select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/88888888-8888-4888-8888-888888888888.jpg')
$$, '42501', null, 'B1은 가족 A 폴더에 올릴 수 없음 (S-32)');
select is(pg_temp.n_update('a3a3a3a3-0000-4000-8000-0000000000aa/11111111-1111-4111-8111-111111111111.jpg'),
  0::bigint, 'B1은 가족 A 파일을 덮어쓸 수 없음 (S-31 덮어쓰기)');
select is(pg_temp.n_delete('a3a3a3a3-0000-4000-8000-0000000000aa/11111111-1111-4111-8111-111111111111.jpg'),
  0::bigint, 'B1은 가족 A 파일을 삭제할 수 없음 (S-31 삭제)');
select is(pg_temp.n_update('b3b3b3b3-0000-4000-8000-0000000000bb/33333333-3333-4333-8333-333333333333.jpg'),
  0::bigint, 'B1도 자기 가족 파일을 수정·이동할 수 없음 (수정 정책 없음)');

-- ---------------------------------------------------------------------------
-- 7. 가족 없는 사용자 (N) (2)
-- ---------------------------------------------------------------------------
select pg_temp.login('c3c3c3c3-0000-4000-8000-000000000001');

select is(pg_temp.n_visible(''), 0::bigint, '가족 없는 사용자는 파일을 하나도 볼 수 없음');
select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg')
$$, '42501', null, '가족 없는 사용자는 올릴 수 없음');

-- ---------------------------------------------------------------------------
-- 8. 로그인하지 않은 사용자 (anon) (3)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
set local role anon;

select is(pg_temp.n_visible(''), 0::bigint, 'anon은 파일을 하나도 볼 수 없음 (S-30)');
select throws_ok($$
  insert into storage.objects (bucket_id, name) values
    ('family-photos', 'a3a3a3a3-0000-4000-8000-0000000000aa/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg')
$$, '42501', null, 'anon은 올릴 수 없음');
select is(pg_temp.n_delete('a3a3a3a3-0000-4000-8000-0000000000aa/11111111-1111-4111-8111-111111111111.jpg'),
  0::bigint, 'anon은 삭제할 수 없음');

-- ---------------------------------------------------------------------------
-- 9. 결과 확인 (postgres 권한) (2)
-- ---------------------------------------------------------------------------
reset role;

select set_eq(
  $$ select name from storage.objects
     where bucket_id = 'family-photos' and name like 'b3b3b3b3-%' $$,
  array[
    'b3b3b3b3-0000-4000-8000-0000000000bb/33333333-3333-4333-8333-333333333333.jpg',
    'b3b3b3b3-0000-4000-8000-0000000000bb/44444444-4444-4444-8444-444444444444.webp'
  ],
  '가족 B 파일은 그대로 남아 있고 다른 가족이 올린 파일도 없음');
select is(
  (select metadata from storage.objects
   where name = 'a3a3a3a3-0000-4000-8000-0000000000aa/11111111-1111-4111-8111-111111111111.jpg'),
  null::jsonb,
  '가족 A 파일은 덮어써지지 않음');

select * from finish();
rollback;
