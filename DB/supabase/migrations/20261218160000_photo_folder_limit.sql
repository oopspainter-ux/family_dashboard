-- WU-15: 사진 저장소 직접 업로드에도 가족당 200장 제한 (사용자 결정, WU-08·WU-14 인계 메모)
--
-- 문제: 200장 제한(TS §6.3, T-8)은 백엔드 POST /photos/upload-url에서만 확인했어요.
--       로그인한 사용자는 공개 키 + 자기 토큰으로 Storage API를 바로 불러 자기 가족 폴더에
--       제한 없이 올릴 수 있었어요(무료 Storage 1GB를 다 채울 수 있음).
-- 조치: family_photos_insert 정책에 "가족 폴더의 파일이 200개 미만" 조건을 더해요.
--       등록 전·등록 안 된 파일도 파일 수에 들어가요(백엔드 countFiles와 같은 기준).
-- 이미 적용된 마이그레이션은 고치지 않고, 정책만 새로 만들어요.

-- 가족 폴더의 파일 수가 200개 미만인지 (경로 모양 검사는 can_upload_photo_path가 해요)
-- security definer: 정책 안에서 RLS와 상관없이 폴더 전체 파일 수를 세려고요.
-- 폴더 이름만 받고 결과는 참·거짓뿐이라 다른 가족 정보가 새지 않아요.
create function private.photo_folder_has_room(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) < 200
  from storage.objects o
  where o.bucket_id = 'family-photos'
    and o.name like split_part(p_name, '/', 1) || '/%';
$$;

revoke all on function private.photo_folder_has_room(text) from public, anon;
grant execute on function private.photo_folder_has_room(text) to authenticated, service_role;

drop policy family_photos_insert on storage.objects;

create policy family_photos_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'family-photos'
    and private.can_upload_photo_path(name)
    and private.photo_folder_has_room(name)
  );
