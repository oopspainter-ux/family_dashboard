-- WU-15 pgTAP: 사진 저장소 직접 업로드도 가족 폴더당 200개까지만 (20261218160000_photo_folder_limit.sql)
-- 실행: npm run db:test
--
-- 가족 A(관리자 A1)는 199개 → 1개 더 올리기 가능 → 201번째 거부. 가족 B는 영향 없음.

begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

insert into auth.users (id, email) values
  ('a5a5a5a5-0000-4000-8000-000000000001', 'wu15-a1@test.local'),
  ('b5b5b5b5-0000-4000-8000-000000000001', 'wu15-b1@test.local');

insert into public.households (id, name) values
  ('a5a5a5a5-0000-4000-8000-0000000000aa', '제한 가족 A'),
  ('b5b5b5b5-0000-4000-8000-0000000000bb', '제한 가족 B');

insert into public.household_members (household_id, user_id, display_name, role) values
  ('a5a5a5a5-0000-4000-8000-0000000000aa', 'a5a5a5a5-0000-4000-8000-000000000001', 'A1', 'admin'),
  ('b5b5b5b5-0000-4000-8000-0000000000bb', 'b5b5b5b5-0000-4000-8000-000000000001', 'B1', 'admin');

-- 가족 A 폴더에 파일 199개 (postgres 권한, 정책 밖)
insert into storage.objects (bucket_id, name)
select 'family-photos', 'a5a5a5a5-0000-4000-8000-0000000000aa/' || gen_random_uuid() || '.jpg'
from generate_series(1, 199);

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- 함수 권한
select is(has_function_privilege('anon', 'private.photo_folder_has_room(text)', 'execute'), false,
  'anon은 photo_folder_has_room 실행 불가');
select is(
  (select prosecdef and proconfig @> array['search_path=""']
   from pg_proc where oid = 'private.photo_folder_has_room(text)'::regprocedure),
  true, 'photo_folder_has_room은 security definer + search_path 고정');

set local role authenticated;
select pg_temp.login('a5a5a5a5-0000-4000-8000-000000000001');

select lives_ok($$
  insert into storage.objects (bucket_id, name)
  values ('family-photos', 'a5a5a5a5-0000-4000-8000-0000000000aa/00000000-0000-4000-8000-000000000200.jpg')
$$, '199개일 때 200번째 직접 업로드는 허용');

select throws_ok($$
  insert into storage.objects (bucket_id, name)
  values ('family-photos', 'a5a5a5a5-0000-4000-8000-0000000000aa/00000000-0000-4000-8000-000000000201.jpg')
$$, '42501', null, '200개가 차면 201번째 직접 업로드 거부');

select throws_ok($$
  insert into storage.objects (bucket_id, name)
  values ('family-photos', 'b5b5b5b5-0000-4000-8000-0000000000bb/00000000-0000-4000-8000-000000000001.jpg')
$$, '42501', null, '다른 가족 폴더 업로드는 여전히 거부');

-- 가족 B는 자기 폴더에 올릴 수 있어요 (A의 장수와 무관)
select pg_temp.login('b5b5b5b5-0000-4000-8000-000000000001');
select lives_ok($$
  insert into storage.objects (bucket_id, name)
  values ('family-photos', 'b5b5b5b5-0000-4000-8000-0000000000bb/00000000-0000-4000-8000-000000000002.png')
$$, '다른 가족(B)은 A의 장수와 관계없이 업로드 가능');

select is(private.photo_folder_has_room('a5a5a5a5-0000-4000-8000-0000000000aa/x.jpg'), false,
  '폴더 확인 함수는 참·거짓만 돌려줌 (A 폴더 가득 참)');

reset role;
select is((select count(*) from storage.objects where name like 'a5a5a5a5-0000-4000-8000-0000000000aa/%'), 200::bigint,
  '가족 A 폴더 파일은 정확히 200개');

select * from finish();
rollback;
