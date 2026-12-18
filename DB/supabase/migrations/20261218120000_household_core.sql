-- WU-01: 가족·구성원·초대 스키마 + RLS + 함수
-- 참고: docs/2_TECH_SPEC.md §5.3, §6, §6.1, §6.2
--
-- 원칙
-- - 공격자가 공개(publishable) 키와 자기 토큰으로 Supabase API를 직접 부른다고 가정해요.
-- - 모든 테이블에 RLS를 켜고, anon에는 어떤 권한도 주지 않아요.
-- - 소속 정보(household_id, user_id, role)는 일반 수정으로 바꿀 수 없게 컬럼 권한으로 막아요.
-- - security definer 함수는 search_path를 빈 값으로 고정하고 모든 이름을 스키마까지 적어요.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 내부 스키마 (API에 노출하지 않음: config.jsonc의 api.schemas에 넣지 않아요)
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 테이블
-- ---------------------------------------------------------------------------
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 50),
  region_name text check (char_length(region_name) <= 100),
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  timezone text not null default 'Asia/Seoul' check (char_length(timezone) between 1 and 64),
  recycling_weekdays int[] not null default '{}'
    check (recycling_weekdays <@ array[1, 2, 3, 4, 5, 6, 7]),
  slideshow_idle_minutes int not null default 5 check (slideshow_idle_minutes between 1 and 120),
  slideshow_night_start time,
  slideshow_night_end time,
  created_at timestamptz not null default now()
);
comment on table public.households is '가족과 가족 설정';

create table public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  -- 아이 프로필은 계정이 없어서 null
  user_id uuid references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 30),
  color text not null default '#4F7CFF' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  role text not null check (role in ('admin', 'parent', 'child')),
  neis_office_code text check (char_length(neis_office_code) <= 20),
  neis_school_code text check (char_length(neis_school_code) <= 20),
  school_name text check (char_length(school_name) <= 100),
  created_at timestamptz not null default now(),
  -- 아이는 계정 없음, 부모(admin/parent)는 계정 필수
  constraint household_members_child_has_no_user
    check ((role = 'child') = (user_id is null)),
  -- 학교 정보는 아이만
  constraint household_members_school_only_child
    check (role = 'child' or (neis_office_code is null and neis_school_code is null and school_name is null)),
  constraint household_members_household_user_key unique (household_id, user_id),
  -- MVP: 사용자 한 명은 가족 하나에만 속해요 (null인 아이 프로필은 제외됨)
  constraint household_members_user_key unique (user_id)
);
comment on table public.household_members is '가족 구성원 (부모 계정 + 아이 프로필)';
create index household_members_household_id_idx on public.household_members (household_id);

create table public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  -- 원래 코드는 저장하지 않고 sha256 해시(hex)만 저장해요
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default (now() + interval '48 hours'),
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.household_invites is '일회용·만료형 초대 코드 (해시만 저장)';
create index household_invites_household_id_idx on public.household_invites (household_id);
create index household_invites_used_by_idx on public.household_invites (used_by);
create index household_invites_created_by_idx on public.household_invites (created_by);

-- ---------------------------------------------------------------------------
-- 구성원 확인 함수 (RLS 정책에서 사용)
-- ---------------------------------------------------------------------------
create function private.is_household_member(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.household_members m
    where m.household_id = p_household_id
      and m.user_id = (select auth.uid())
  );
$$;

create function private.is_household_admin(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.household_members m
    where m.household_id = p_household_id
      and m.user_id = (select auth.uid())
      and m.role = 'admin'
  );
$$;

revoke all on function private.is_household_member(uuid) from public, anon;
revoke all on function private.is_household_admin(uuid) from public, anon;
grant execute on function private.is_household_member(uuid) to authenticated, service_role;
grant execute on function private.is_household_admin(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 테이블 권한: 기본 권한을 모두 회수하고 필요한 것만 authenticated에 줘요
-- (service_role은 백엔드 services/admin의 탈퇴·가족 삭제용으로 그대로 둬요)
-- ---------------------------------------------------------------------------
revoke all on table public.households from public, anon, authenticated;
revoke all on table public.household_members from public, anon, authenticated;
revoke all on table public.household_invites from public, anon, authenticated;

-- households: 조회, 설정 변경(관리자). 생성은 create_household, 삭제는 백엔드에서만.
grant select on table public.households to authenticated;
grant update (
  name, region_name, latitude, longitude, timezone, recycling_weekdays,
  slideshow_idle_minutes, slideshow_night_start, slideshow_night_end
) on table public.households to authenticated;

-- household_members: 조회, 아이 프로필 추가(관리자), 이름·색·학교 수정, 삭제(관리자).
-- household_id, user_id, role은 수정 권한이 없어요(권한 올리기 방지). user_id는 추가할 때도 못 넣어요.
grant select on table public.household_members to authenticated;
grant insert (
  household_id, display_name, color, role, neis_office_code, neis_school_code, school_name
) on table public.household_members to authenticated;
grant update (
  display_name, color, neis_office_code, neis_school_code, school_name
) on table public.household_members to authenticated;
grant delete on table public.household_members to authenticated;

-- household_invites: 직접 접근 권한 없음. create_invite / join_household로만 다뤄요.

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;

-- households
create policy "households_select_member"
  on public.households for select to authenticated
  using ((select private.is_household_member(id)));

create policy "households_update_admin"
  on public.households for update to authenticated
  using ((select private.is_household_admin(id)))
  with check ((select private.is_household_admin(id)));

-- household_members
create policy "household_members_select_member"
  on public.household_members for select to authenticated
  using ((select private.is_household_member(household_id)));

-- 직접 추가는 관리자의 아이 프로필만 (부모 합류는 join_household)
create policy "household_members_insert_child_by_admin"
  on public.household_members for insert to authenticated
  with check (
    role = 'child'
    and user_id is null
    and (select private.is_household_admin(household_id))
  );

-- 관리자는 가족 구성원 누구나, 그 밖에는 본인 행만 수정
create policy "household_members_update_admin_or_self"
  on public.household_members for update to authenticated
  using (
    (select private.is_household_admin(household_id))
    or user_id = (select auth.uid())
  )
  with check (
    (select private.is_household_admin(household_id))
    or user_id = (select auth.uid())
  );

-- 관리자만 삭제, 관리자 자신의 행은 못 지움 (탈퇴는 백엔드 §6.5 경로)
create policy "household_members_delete_admin"
  on public.household_members for delete to authenticated
  using (
    (select private.is_household_admin(household_id))
    and user_id is distinct from (select auth.uid())
  );

-- household_invites: 정책 없음 = 일반 사용자 접근 불가 (RLS는 켜 둠)

-- ---------------------------------------------------------------------------
-- RPC (security definer, authenticated만 실행)
-- ---------------------------------------------------------------------------

-- 가입 메타데이터의 display_name이 있으면 쓰고, 없으면 기본값. 나중에 프로필에서 바꿀 수 있어요.
create function private.default_display_name(p_user_id uuid, p_fallback text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(left(btrim(u.raw_user_meta_data ->> 'display_name'), 30), ''),
    p_fallback
  )
  from auth.users u
  where u.id = p_user_id;
$$;
revoke all on function private.default_display_name(uuid, text) from public, anon, authenticated;

-- 가족 생성 + 호출한 사용자를 admin으로 등록
create function public.create_household(name text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(create_household.name);
  v_household_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if v_name is null or char_length(v_name) not between 1 and 50 then
    raise exception 'invalid household name' using errcode = '22023';
  end if;

  if exists (select 1 from public.household_members m where m.user_id = v_uid) then
    raise exception 'already in a household' using errcode = 'P0001';
  end if;

  insert into public.households (name)
  values (v_name)
  returning id into v_household_id;

  insert into public.household_members (household_id, user_id, display_name, role)
  values (
    v_household_id,
    v_uid,
    coalesce(private.default_display_name(v_uid, '관리자'), '관리자'),
    'admin'
  );

  return v_household_id;
end;
$$;

-- 초대 코드 발급 (관리자만). 원래 코드는 이 응답에서 한 번만 돌려줘요.
create function public.create_invite()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- 헷갈리는 글자(0 O 1 I L) 제외, 31자
  c_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  c_length constant int := 12;
  v_uid uuid := auth.uid();
  v_household_id uuid;
  v_code text;
  v_bytes bytea;
  v_byte int;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select m.household_id into v_household_id
  from public.household_members m
  where m.user_id = v_uid and m.role = 'admin';

  if v_household_id is null then
    raise exception 'only household admin can create invites' using errcode = '42501';
  end if;

  loop
    v_code := '';
    while char_length(v_code) < c_length loop
      v_bytes := extensions.gen_random_bytes(32);
      for i in 0 .. 31 loop
        v_byte := get_byte(v_bytes, i);
        -- 248 = 31 * 8: 이 범위만 써서 글자별 확률을 똑같이 맞춰요
        if v_byte < 248 and char_length(v_code) < c_length then
          v_code := v_code || substr(c_alphabet, (v_byte % 31) + 1, 1);
        end if;
      end loop;
    end loop;

    begin
      insert into public.household_invites (household_id, code_hash, created_by)
      values (
        v_household_id,
        encode(extensions.digest(v_code, 'sha256'), 'hex'),
        v_uid
      );
      exit;
    exception when unique_violation then
      -- 극히 드문 해시 충돌: 새 코드로 다시
    end;
  end loop;

  return v_code;
end;
$$;

-- 초대 코드로 합류: 확인 → parent로 등록 → 코드 사용 처리
create function public.join_household(code text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  -- 대소문자·공백·하이픈은 무시해요
  v_code text := upper(regexp_replace(coalesce(join_household.code, ''), '[\s-]', '', 'g'));
  v_invite public.household_invites%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if char_length(v_code) not between 10 and 64 then
    raise exception 'invalid invite code' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.household_members m where m.user_id = v_uid) then
    raise exception 'already in a household' using errcode = 'P0001';
  end if;

  select * into v_invite
  from public.household_invites i
  where i.code_hash = encode(extensions.digest(v_code, 'sha256'), 'hex')
  for update;

  if not found then
    raise exception 'invalid invite code' using errcode = 'P0001';
  end if;

  if v_invite.used_at is not null then
    raise exception 'invite code already used' using errcode = 'P0001';
  end if;

  if v_invite.expires_at <= now() then
    raise exception 'invite code expired' using errcode = 'P0001';
  end if;

  insert into public.household_members (household_id, user_id, display_name, role)
  values (
    v_invite.household_id,
    v_uid,
    coalesce(private.default_display_name(v_uid, '보호자'), '보호자'),
    'parent'
  );

  update public.household_invites
  set used_at = now(), used_by = v_uid
  where id = v_invite.id;

  return v_invite.household_id;
end;
$$;

revoke all on function public.create_household(text) from public, anon;
revoke all on function public.create_invite() from public, anon;
revoke all on function public.join_household(text) from public, anon;
grant execute on function public.create_household(text) to authenticated;
grant execute on function public.create_invite() to authenticated;
grant execute on function public.join_household(text) to authenticated;
