-- WU-03: 사진 저장소(Storage) + 실시간 반영(Realtime) 발행 설정
--
-- - 비공개 버킷 family-photos: image/jpeg·png·webp, 한 장 최대 5MB (TS §6.3)
-- - storage.objects RLS: 경로 첫 폴더가 "자기 가족 id"일 때만 읽기·올리기·삭제
--   올리기는 photos.storage_path 규칙과 같은 {household_id}/{uuid}.{jpg|png|webp} 형식만 허용
--   덮어쓰기(update)·이동 정책은 만들지 않아요 (파일 이름이 uuid라 덮어쓸 일이 없음)
-- - 가족 데이터 테이블을 supabase_realtime 발행에 추가 (TS §6.4)
-- 이미 적용된 20261218120000_household_core.sql, 20261218130000_feature_tables.sql은 고치지 않아요.

-- ---------------------------------------------------------------------------
-- 1. 버킷
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'family-photos',
  'family-photos',
  false,
  5242880, -- 5MB
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- 2. 경로 확인 함수 (storage.objects 정책에서 사용)
-- ---------------------------------------------------------------------------
-- 첫 폴더가 uuid 모양이 아니면 형 변환 오류 대신 false를 돌려줘요.
-- security invoker: 구성원 확인은 private.is_household_member(security definer)가 해요.
create function private.can_access_photo_path(p_name text)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_folder text := split_part(p_name, '/', 1);
begin
  if v_folder !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return private.is_household_member(v_folder::uuid);
end;
$$;

-- 올리기 전용: 경로 전체가 {household_id}/{uuid}.{jpg|png|webp} 형식이어야 해요.
create function private.can_upload_photo_path(p_name text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
     and private.can_access_photo_path(p_name);
$$;

revoke all on function private.can_access_photo_path(text) from public, anon;
revoke all on function private.can_upload_photo_path(text) from public, anon;
grant execute on function private.can_access_photo_path(text) to authenticated, service_role;
grant execute on function private.can_upload_photo_path(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. storage.objects 정책 (RLS는 Supabase가 기본으로 켜 둠)
-- ---------------------------------------------------------------------------
create policy family_photos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'family-photos' and private.can_access_photo_path(name));

create policy family_photos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'family-photos' and private.can_upload_photo_path(name));

create policy family_photos_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'family-photos' and private.can_access_photo_path(name));

-- ---------------------------------------------------------------------------
-- 4. Realtime 발행
-- ---------------------------------------------------------------------------
-- 대시보드는 household_id=eq.<내 가족> 조건으로 구독해요. households만 id=eq.<내 가족>.
-- household_invites는 넣지 않아요 (대시보드와 무관, 코드 해시가 담긴 표).
alter publication supabase_realtime add table
  public.households,
  public.household_members,
  public.events,
  public.calendar_feeds,
  public.timetable_entries,
  public.supplies,
  public.academy_schedules,
  public.chore_templates,
  public.chore_completions,
  public.meals,
  public.list_items,
  public.memos,
  public.anniversaries,
  public.photos;
