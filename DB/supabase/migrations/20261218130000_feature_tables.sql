-- WU-02: 기능 테이블 + RLS
-- 참고: docs/2_TECH_SPEC.md §6, §6.1, §6.5
--
-- 원칙 (WU-01과 같아요)
-- - 모든 테이블에 RLS. 정책은 "그 행의 가족 구성원만" (private.is_household_member).
-- - anon·public 권한은 모두 회수하고, authenticated에는 필요한 컬럼만 grant 해요.
-- - household_id는 update grant에서 빼서 일반 수정으로 바꿀 수 없어요(권한 올리기 방지).
-- - 구성원·할 일 템플릿 참조는 (household_id, id) 복합 외래 키로 걸어서
--   다른 가족의 구성원·템플릿을 가리킬 수 없게 해요.
-- - 작성자 컬럼(memos.author_member_id, photos.uploaded_by, chore_completions.completed_by)은
--   클라이언트가 넣지 못하고 트리거가 "지금 로그인한 사용자의 구성원 id"로 채워요(작성자 위조 방지).
-- - 요일은 ISO 기준 1(월)~7(일)이에요. households.recycling_weekdays와 같아요.
-- - 가족 행을 지우면 모든 기능 데이터가 함께 지워져요(on delete cascade, TS §6.5).

-- ---------------------------------------------------------------------------
-- 복합 외래 키 대상: (household_id, id)
-- ---------------------------------------------------------------------------
alter table public.household_members
  add constraint household_members_household_id_id_key unique (household_id, id);

-- ---------------------------------------------------------------------------
-- 테이블
-- ---------------------------------------------------------------------------

-- 앱에서 등록한 일정. member_id가 null이면 가족 전체 일정.
create table public.events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean not null default false,
  created_at timestamptz not null default now(),
  constraint events_time_order check (ends_at >= starts_at),
  -- 구성원을 지우면 그 사람 일정은 가족 전체 일정으로 남아요
  constraint events_member_fkey foreign key (household_id, member_id)
    references public.household_members (household_id, id) on delete set null (member_id)
);
comment on table public.events is '앱에서 등록한 일정 (member_id null = 가족 전체)';
create index events_household_starts_idx on public.events (household_id, starts_at);
create index events_household_member_idx on public.events (household_id, member_id);

-- 구글 캘린더 비공개 iCal 주소. API 응답에서는 주소를 가려요(백엔드).
create table public.calendar_feeds (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null,
  label text not null check (char_length(btrim(label)) between 1 and 50),
  ical_url text not null check (char_length(ical_url) <= 2000 and ical_url ~ '^https://[^\s]+$'),
  last_fetched_at timestamptz,
  last_error text check (char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  constraint calendar_feeds_household_url_key unique (household_id, ical_url),
  constraint calendar_feeds_member_fkey foreign key (household_id, member_id)
    references public.household_members (household_id, id) on delete cascade
);
comment on table public.calendar_feeds is '구성원별 구글 캘린더 비공개 iCal 주소';
create index calendar_feeds_household_member_idx on public.calendar_feeds (household_id, member_id);

-- 아이 시간표 (요일·교시별 과목)
create table public.timetable_entries (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null,
  weekday int not null check (weekday between 1 and 7),
  period int not null check (period between 1 and 10),
  subject text not null check (char_length(btrim(subject)) between 1 and 30),
  created_at timestamptz not null default now(),
  constraint timetable_entries_slot_key unique (household_id, member_id, weekday, period),
  constraint timetable_entries_member_fkey foreign key (household_id, member_id)
    references public.household_members (household_id, id) on delete cascade
);
comment on table public.timetable_entries is '아이 시간표 (요일 1=월~7=일, 교시별 과목)';

-- 준비물: 요일 반복(weekday) 또는 특정 날짜(date) 중 하나
create table public.supplies (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null,
  weekday int check (weekday between 1 and 7),
  date date,
  item text not null check (char_length(btrim(item)) between 1 and 100),
  created_at timestamptz not null default now(),
  constraint supplies_weekday_xor_date check ((weekday is null) <> (date is null)),
  constraint supplies_member_fkey foreign key (household_id, member_id)
    references public.household_members (household_id, id) on delete cascade
);
comment on table public.supplies is '준비물 (요일 반복 또는 특정 날짜)';
create index supplies_household_member_idx on public.supplies (household_id, member_id);
create index supplies_household_date_idx on public.supplies (household_id, date) where date is not null;

-- 학원 (매주 반복)
create table public.academy_schedules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 50),
  weekday int not null check (weekday between 1 and 7),
  start_time time not null,
  end_time time not null,
  created_at timestamptz not null default now(),
  constraint academy_schedules_time_order check (end_time > start_time),
  constraint academy_schedules_member_fkey foreign key (household_id, member_id)
    references public.household_members (household_id, id) on delete cascade
);
comment on table public.academy_schedules is '학원 일정 (매주 반복)';
create index academy_schedules_household_member_idx
  on public.academy_schedules (household_id, member_id, weekday);

-- 반복 할 일 템플릿
create table public.chore_templates (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  points int not null default 1 check (points between 0 and 100),
  weekdays int[] not null default '{1,2,3,4,5,6,7}'
    check (cardinality(weekdays) between 1 and 7 and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  -- chore_completions의 복합 외래 키 대상
  constraint chore_templates_household_id_id_key unique (household_id, id),
  constraint chore_templates_member_fkey foreign key (household_id, member_id)
    references public.household_members (household_id, id) on delete cascade
);
comment on table public.chore_templates is '아이 반복 할 일과 포인트';
create index chore_templates_household_member_idx on public.chore_templates (household_id, member_id);

-- 할 일 완료 기록. 포인트는 이 표의 합계예요.
-- member_id·points는 트리거가 템플릿에서 복사해요(클라이언트가 넣지 못함).
-- 템플릿을 지워도 이미 받은 포인트는 남아요(template_id만 null).
create table public.chore_completions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  template_id uuid,
  member_id uuid not null,
  date date not null,
  points int not null check (points between 0 and 100),
  completed_by uuid,
  created_at timestamptz not null default now(),
  constraint chore_completions_template_date_key unique (template_id, date),
  constraint chore_completions_template_fkey foreign key (household_id, template_id)
    references public.chore_templates (household_id, id) on delete set null (template_id),
  constraint chore_completions_member_fkey foreign key (household_id, member_id)
    references public.household_members (household_id, id) on delete cascade,
  constraint chore_completions_completed_by_fkey foreign key (household_id, completed_by)
    references public.household_members (household_id, id) on delete set null (completed_by)
);
comment on table public.chore_completions is '할 일 완료 기록 (포인트 = 합계)';
create index chore_completions_household_template_idx on public.chore_completions (household_id, template_id);
create index chore_completions_household_member_date_idx
  on public.chore_completions (household_id, member_id, date);
create index chore_completions_household_completed_by_idx
  on public.chore_completions (household_id, completed_by);

-- 저녁 메뉴 (가족당 하루 하나)
create table public.meals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  date date not null,
  dinner_menu text not null check (char_length(btrim(dinner_menu)) between 1 and 200),
  created_at timestamptz not null default now(),
  constraint meals_household_date_key unique (household_id, date)
);
comment on table public.meals is '날짜별 저녁 메뉴';

-- 장보기·공용 할 일
create table public.list_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  list_type text not null check (list_type in ('shopping', 'todo')),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  done boolean not null default false,
  created_at timestamptz not null default now()
);
comment on table public.list_items is '장보기(shopping)·공용 할 일(todo) 목록';
create index list_items_household_type_idx on public.list_items (household_id, list_type, done);

-- 가족 메모판. 작성자가 탈퇴·삭제되면 author_member_id는 null("탈퇴한 구성원").
create table public.memos (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  content text not null check (char_length(btrim(content)) between 1 and 500),
  author_member_id uuid,
  created_at timestamptz not null default now(),
  constraint memos_author_fkey foreign key (household_id, author_member_id)
    references public.household_members (household_id, id) on delete set null (author_member_id)
);
comment on table public.memos is '가족 메모판';
create index memos_household_created_idx on public.memos (household_id, created_at desc);
create index memos_household_author_idx on public.memos (household_id, author_member_id);

-- 기념일 D-day
create table public.anniversaries (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 50),
  date date not null,
  repeats_yearly boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table public.anniversaries is '기념일 (매년 반복 여부)';
create index anniversaries_household_date_idx on public.anniversaries (household_id, date);

-- 사진 정보. 파일은 Storage(family-photos 버킷, WU-03)에 있어요.
-- storage_path는 반드시 "{household_id}/{uuid}.{jpg|png|webp}" 형태:
-- 다른 가족 폴더의 파일을 가리키는 행을 만들 수 없어요.
create table public.photos (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  storage_path text not null unique,
  uploaded_by uuid,
  width int not null check (width between 1 and 10000),
  height int not null check (height between 1 and 10000),
  size_bytes int not null check (size_bytes between 1 and 5242880),
  created_at timestamptz not null default now(),
  constraint photos_storage_path_in_household check (
    storage_path ~ ('^' || household_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
  ),
  constraint photos_uploaded_by_fkey foreign key (household_id, uploaded_by)
    references public.household_members (household_id, id) on delete set null (uploaded_by)
);
comment on table public.photos is '가족 사진 정보 (파일은 Storage)';
create index photos_household_created_idx on public.photos (household_id, created_at);
create index photos_household_uploaded_by_idx on public.photos (household_id, uploaded_by);

-- ---------------------------------------------------------------------------
-- 트리거 함수 (private 스키마, security invoker: 호출한 사용자의 RLS 그대로 적용)
-- ---------------------------------------------------------------------------

-- 작성자 컬럼(TG_ARGV[0])을 "로그인한 사용자의 이 가족 구성원 id"로 채워요.
-- 로그인 정보가 없는 경우(seed, 관리 작업)는 넣은 값을 그대로 둬요.
create function private.set_author_member()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_member_id uuid;
begin
  if v_uid is not null then
    select m.id into v_member_id
    from public.household_members m
    where m.household_id = new.household_id
      and m.user_id = v_uid;

    new := jsonb_populate_record(new, jsonb_build_object(tg_argv[0], v_member_id));
  end if;
  return new;
end;
$$;

-- 할 일 완료: member_id·points를 템플릿에서 복사해요.
create function private.fill_chore_completion()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_template public.chore_templates%rowtype;
begin
  select t.* into v_template
  from public.chore_templates t
  where t.id = new.template_id
    and t.household_id = new.household_id;

  if not found then
    raise exception 'chore template not found' using errcode = '23503';
  end if;

  new.member_id := v_template.member_id;
  new.points := v_template.points;
  return new;
end;
$$;

revoke all on function private.set_author_member() from public, anon, authenticated;
revoke all on function private.fill_chore_completion() from public, anon, authenticated;

create trigger memos_set_author
  before insert on public.memos
  for each row execute function private.set_author_member('author_member_id');

create trigger photos_set_uploaded_by
  before insert on public.photos
  for each row execute function private.set_author_member('uploaded_by');

create trigger chore_completions_fill
  before insert on public.chore_completions
  for each row execute function private.fill_chore_completion();

create trigger chore_completions_set_completed_by
  before insert on public.chore_completions
  for each row execute function private.set_author_member('completed_by');

-- ---------------------------------------------------------------------------
-- 테이블 권한: 기본 권한을 모두 회수하고 필요한 컬럼만 authenticated에 줘요
-- (household_id는 insert에만 있고 update에는 없어요)
-- ---------------------------------------------------------------------------
revoke all on table
  public.events, public.calendar_feeds, public.timetable_entries, public.supplies,
  public.academy_schedules, public.chore_templates, public.chore_completions, public.meals,
  public.list_items, public.memos, public.anniversaries, public.photos
from public, anon, authenticated;

grant select, delete on table
  public.events, public.calendar_feeds, public.timetable_entries, public.supplies,
  public.academy_schedules, public.chore_templates, public.chore_completions, public.meals,
  public.list_items, public.memos, public.anniversaries, public.photos
to authenticated;

grant insert (household_id, member_id, title, starts_at, ends_at, all_day) on public.events to authenticated;
grant update (member_id, title, starts_at, ends_at, all_day) on public.events to authenticated;

grant insert (household_id, member_id, label, ical_url) on public.calendar_feeds to authenticated;
grant update (label, ical_url, last_fetched_at, last_error) on public.calendar_feeds to authenticated;

grant insert (household_id, member_id, weekday, period, subject) on public.timetable_entries to authenticated;
grant update (weekday, period, subject) on public.timetable_entries to authenticated;

grant insert (household_id, member_id, weekday, date, item) on public.supplies to authenticated;
grant update (weekday, date, item) on public.supplies to authenticated;

grant insert (household_id, member_id, name, weekday, start_time, end_time) on public.academy_schedules to authenticated;
grant update (name, weekday, start_time, end_time) on public.academy_schedules to authenticated;

grant insert (household_id, member_id, title, points, weekdays, active) on public.chore_templates to authenticated;
grant update (member_id, title, points, weekdays, active) on public.chore_templates to authenticated;

-- 완료 기록은 체크(추가)·취소(삭제)만. member_id·points·completed_by는 트리거가 채워요.
grant insert (household_id, template_id, date) on public.chore_completions to authenticated;

grant insert (household_id, date, dinner_menu) on public.meals to authenticated;
grant update (dinner_menu) on public.meals to authenticated;

grant insert (household_id, list_type, title, done) on public.list_items to authenticated;
grant update (list_type, title, done) on public.list_items to authenticated;

grant insert (household_id, content) on public.memos to authenticated;
grant update (content) on public.memos to authenticated;

grant insert (household_id, title, date, repeats_yearly) on public.anniversaries to authenticated;
grant update (title, date, repeats_yearly) on public.anniversaries to authenticated;

-- 사진은 등록·삭제만 (백엔드가 사용자 토큰으로 처리, TS §6.3)
grant insert (household_id, storage_path, width, height, size_bytes) on public.photos to authenticated;

-- ---------------------------------------------------------------------------
-- RLS: 가족 구성원만 조회·추가·수정·삭제
-- ---------------------------------------------------------------------------
alter table public.events enable row level security;
alter table public.calendar_feeds enable row level security;
alter table public.timetable_entries enable row level security;
alter table public.supplies enable row level security;
alter table public.academy_schedules enable row level security;
alter table public.chore_templates enable row level security;
alter table public.chore_completions enable row level security;
alter table public.meals enable row level security;
alter table public.list_items enable row level security;
alter table public.memos enable row level security;
alter table public.anniversaries enable row level security;
alter table public.photos enable row level security;

create policy "events_member_all" on public.events for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "calendar_feeds_member_all" on public.calendar_feeds for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "timetable_entries_member_all" on public.timetable_entries for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "supplies_member_all" on public.supplies for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "academy_schedules_member_all" on public.academy_schedules for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "chore_templates_member_all" on public.chore_templates for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "chore_completions_member_all" on public.chore_completions for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "meals_member_all" on public.meals for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "list_items_member_all" on public.list_items for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "memos_member_all" on public.memos for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "anniversaries_member_all" on public.anniversaries for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));

create policy "photos_member_all" on public.photos for all to authenticated
  using ((select private.is_household_member(household_id)))
  with check ((select private.is_household_member(household_id)));
