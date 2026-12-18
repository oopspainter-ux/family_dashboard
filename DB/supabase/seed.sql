-- 로컬 개발용 샘플 데이터 (db:reset 때 마이그레이션 다음에 postgres 권한으로 적용돼요).
--
-- 가족 1 "우리 가족"  : 엄마(admin) · 아빠(parent) · 첫째(child, 초등) · 둘째(child, 유치원)
-- 가족 2 "옆집 가족"  : 이웃(admin) · 막내(child)  ← 가족 사이 격리 확인용
--
-- - 날짜는 current_date 기준이라 언제 reset 해도 "오늘·이번 주" 화면에 데이터가 보여요.
-- - 샘플 계정에는 비밀번호가 없어요. 로컬에서 이 계정으로 로그인하려면
--   Studio(Authentication)에서 매직 링크를 보내고 Mailpit(로컬 메일함)에서 열어요.
--   직접 가입한 새 계정을 쓰는 것도 괜찮아요.
-- - 사진(photos)은 Storage 파일이 있어야 해서 샘플에 넣지 않아요(WU-03 이후).
-- - 요일은 1(월)~7(일).

-- ---------------------------------------------------------------------------
-- 계정 (auth.users + auth.identities)
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('display_name', u.display_name),
  now(), now(), '', '', '', ''
from (values
  ('11111111-1111-4111-8111-000000000001'::uuid, 'mom@example.test', '엄마'),
  ('11111111-1111-4111-8111-000000000002'::uuid, 'dad@example.test', '아빠'),
  ('22222222-2222-4222-8222-000000000001'::uuid, 'neighbor@example.test', '이웃')
) as u (id, email, display_name);

insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id::text, u.id,
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', now(), now(), now()
from auth.users u
where u.email like '%@example.test';

-- ---------------------------------------------------------------------------
-- 가족과 구성원
-- ---------------------------------------------------------------------------
insert into public.households (
  id, name, region_name, latitude, longitude, recycling_weekdays,
  slideshow_idle_minutes, slideshow_night_start, slideshow_night_end
) values
  ('a0000000-0000-4000-8000-000000000001', '우리 가족', '인천광역시 연수구 송도3동', 37.3849, 126.6471,
   '{2,5}', 5, '22:00', '07:00'),
  ('b0000000-0000-4000-8000-000000000001', '옆집 가족', '부산광역시 해운대구', 35.1631, 129.1636,
   '{3}', 10, null, null);

insert into public.household_members (
  id, household_id, user_id, display_name, color, role,
  neis_office_code, neis_school_code, school_name
) values
  ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   '11111111-1111-4111-8111-000000000001', '엄마', '#E8590C', 'admin', null, null, null),
  ('a1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
   '11111111-1111-4111-8111-000000000002', '아빠', '#1C7ED6', 'parent', null, null, null),
  ('a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001',
   null, '첫째', '#2F9E44', 'child', 'E10', '7341253', '인천송명초등학교'),
  ('a1000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001',
   null, '둘째', '#AE3EC9', 'child', null, null, null),
  ('b1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001',
   '22222222-2222-4222-8222-000000000001', '이웃', '#F08C00', 'admin', null, null, null),
  ('b1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001',
   null, '막내', '#0CA678', 'child', null, null, null);

-- ---------------------------------------------------------------------------
-- 가족 1: 우리 가족
-- ---------------------------------------------------------------------------
-- 이번 주 일정 (오늘이 속한 주의 월요일 기준)
with wk as (select date_trunc('week', current_date)::date as mon)
insert into public.events (household_id, member_id, title, starts_at, ends_at, all_day)
select 'a0000000-0000-4000-8000-000000000001', e.member_id, e.title,
       (wk.mon + e.day_offset) + e.start_t, (wk.mon + e.day_offset) + e.end_t, e.all_day
from wk, (values
  (null::uuid, '가족 외식', 5, time '18:00', time '20:00', false),
  ('a1000000-0000-4000-8000-000000000001'::uuid, '엄마 회사 회식', 2, time '19:00', time '22:00', false),
  ('a1000000-0000-4000-8000-000000000002'::uuid, '아빠 출장', 3, time '00:00', time '23:59', true),
  ('a1000000-0000-4000-8000-000000000003'::uuid, '첫째 학교 공개수업', 1, time '10:00', time '11:00', false),
  ('a1000000-0000-4000-8000-000000000004'::uuid, '둘째 소풍', 4, time '09:00', time '14:00', false)
) as e (member_id, title, day_offset, start_t, end_t, all_day);

-- 오늘도 하나 (대시보드에 바로 보이게)
insert into public.events (household_id, member_id, title, starts_at, ends_at, all_day)
values ('a0000000-0000-4000-8000-000000000001', null, '저녁 장보기',
        current_date + time '17:00', current_date + time '18:00', false);

-- 첫째 시간표 (월~금, 4교시)
insert into public.timetable_entries (household_id, member_id, weekday, period, subject)
select 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', d, p,
       (array['국어', '수학', '통합', '창체', '음악', '체육', '영어', '미술'])[((d + p) % 8) + 1]
from generate_series(1, 5) d, generate_series(1, 4) p;

-- 준비물 (요일 반복 + 오늘 날짜)
insert into public.supplies (household_id, member_id, weekday, date, item) values
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', 1, null, '실내화'),
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', 3, null, '리코더'),
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', null, current_date, '색종이'),
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000004', null, current_date + 1, '도시락');

-- 학원 (매주 반복)
insert into public.academy_schedules (household_id, member_id, name, weekday, start_time, end_time) values
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', '피아노', 1, '15:00', '16:00'),
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', '태권도', 3, '16:00', '17:00'),
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', '피아노', 5, '15:00', '16:00'),
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000004', '미술', 2, '14:00', '15:00');

-- 반복 할 일
insert into public.chore_templates (id, household_id, member_id, title, points, weekdays) values
  ('a2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   'a1000000-0000-4000-8000-000000000003', '양치하기', 1, '{1,2,3,4,5,6,7}'),
  ('a2000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
   'a1000000-0000-4000-8000-000000000003', '책 30분 읽기', 3, '{1,2,3,4,5}'),
  ('a2000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001',
   'a1000000-0000-4000-8000-000000000004', '장난감 정리', 2, '{1,2,3,4,5,6,7}');

-- 지난 며칠간 완료 기록 (member_id·points는 트리거가 템플릿에서 복사)
insert into public.chore_completions (household_id, template_id, date, completed_by)
select 'a0000000-0000-4000-8000-000000000001', t.id, current_date - d, 'a1000000-0000-4000-8000-000000000001'
from (values
  ('a2000000-0000-4000-8000-000000000001'::uuid),
  ('a2000000-0000-4000-8000-000000000003'::uuid)
) as t (id), generate_series(1, 3) d;

-- 저녁 메뉴 (어제~모레)
insert into public.meals (household_id, date, dinner_menu)
select 'a0000000-0000-4000-8000-000000000001', current_date + d, m
from (values (-1, '김치찌개'), (0, '불고기, 된장국'), (1, '카레라이스'), (2, '생선구이')) as x (d, m);

-- 장보기·공용 할 일
insert into public.list_items (household_id, list_type, title, done) values
  ('a0000000-0000-4000-8000-000000000001', 'shopping', '우유', false),
  ('a0000000-0000-4000-8000-000000000001', 'shopping', '계란 30구', false),
  ('a0000000-0000-4000-8000-000000000001', 'shopping', '사과', true),
  ('a0000000-0000-4000-8000-000000000001', 'todo', '가스 점검 신청', false),
  ('a0000000-0000-4000-8000-000000000001', 'todo', '자동차 보험 갱신', false);

-- 메모
insert into public.memos (household_id, content, author_member_id, created_at) values
  ('a0000000-0000-4000-8000-000000000001', '이번 주 토요일 할머니 댁 방문해요!',
   'a1000000-0000-4000-8000-000000000001', now() - interval '1 day'),
  ('a0000000-0000-4000-8000-000000000001', '현관 전구 갈았어요.',
   'a1000000-0000-4000-8000-000000000002', now() - interval '2 hours');

-- 기념일
insert into public.anniversaries (household_id, title, date, repeats_yearly) values
  ('a0000000-0000-4000-8000-000000000001', '결혼기념일', current_date + 12, true),
  ('a0000000-0000-4000-8000-000000000001', '첫째 생일', current_date + 40, true),
  ('a0000000-0000-4000-8000-000000000001', '가족 여행', current_date + 5, false);

-- 구글 캘린더 iCal 주소 (가짜 주소, 실제로 불러오지 않아요)
insert into public.calendar_feeds (household_id, member_id, label, ical_url) values
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '엄마 회사',
   'https://calendar.google.com/calendar/ical/sample-mom%40example.test/private-0000/basic.ics');

-- ---------------------------------------------------------------------------
-- 가족 2: 옆집 가족 (격리 확인용으로 모든 기능 테이블에 조금씩)
-- ---------------------------------------------------------------------------
insert into public.events (household_id, member_id, title, starts_at, ends_at, all_day) values
  ('b0000000-0000-4000-8000-000000000001', null, '옆집 바다 여행',
   current_date + time '10:00', current_date + time '18:00', false);

insert into public.timetable_entries (household_id, member_id, weekday, period, subject) values
  ('b0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000002', 1, 1, '즐거운 생활');

insert into public.supplies (household_id, member_id, weekday, date, item) values
  ('b0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000002', 2, null, '물통');

insert into public.academy_schedules (household_id, member_id, name, weekday, start_time, end_time) values
  ('b0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000002', '수영', 4, '16:00', '17:00');

insert into public.chore_templates (id, household_id, member_id, title, points) values
  ('b2000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001',
   'b1000000-0000-4000-8000-000000000002', '신발 정리', 1);

insert into public.chore_completions (household_id, template_id, date, completed_by) values
  ('b0000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001',
   current_date - 1, 'b1000000-0000-4000-8000-000000000001');

insert into public.meals (household_id, date, dinner_menu) values
  ('b0000000-0000-4000-8000-000000000001', current_date, '해물파전');

insert into public.list_items (household_id, list_type, title) values
  ('b0000000-0000-4000-8000-000000000001', 'shopping', '옆집 비밀 장보기');

insert into public.memos (household_id, content, author_member_id) values
  ('b0000000-0000-4000-8000-000000000001', '옆집 가족만 보는 메모', 'b1000000-0000-4000-8000-000000000001');

insert into public.anniversaries (household_id, title, date) values
  ('b0000000-0000-4000-8000-000000000001', '옆집 개업일', current_date + 20);

insert into public.calendar_feeds (household_id, member_id, label, ical_url) values
  ('b0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', '이웃 일정',
   'https://calendar.google.com/calendar/ical/sample-neighbor%40example.test/private-0000/basic.ics');
