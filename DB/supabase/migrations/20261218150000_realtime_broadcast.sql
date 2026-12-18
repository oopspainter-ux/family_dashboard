-- WU-13: 실시간 반영을 Broadcast 방식으로 (TS §6.4)
--
-- - 가족 데이터 테이블 14개를 supabase_realtime 발행에서 빼요.
--   (Postgres 변경 알림은 조건 없이 구독하면 다른 가족의 삭제 알림이 오기 때문이에요. WU-03 인계 메모)
-- - 그 테이블들의 추가·수정·삭제 트리거가 비공개 채널 household:<가족 id>로 이벤트 change를 보내요.
--   내용은 { table, op }뿐이고 행 내용은 보내지 않아요.
-- - realtime.messages RLS: authenticated가 자기 가족 채널만 받을 수 있어요. 보내기 정책은 없어요.

-- ---------------------------------------------------------------------------
-- 1. Postgres 변경 알림 발행에서 빼기
-- ---------------------------------------------------------------------------
alter publication supabase_realtime drop table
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

-- ---------------------------------------------------------------------------
-- 2. 채널 이름 확인 함수: 'household:<uuid>'이고 그 가족 구성원이면 true
-- ---------------------------------------------------------------------------
create function private.can_receive_household_topic(p_topic text)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_topic is null
     or p_topic !~ '^household:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return private.is_household_member(substr(p_topic, 11)::uuid);
end;
$$;

revoke all on function private.can_receive_household_topic(text) from public, anon;
grant execute on function private.can_receive_household_topic(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. 변경 신호 트리거 함수
-- ---------------------------------------------------------------------------
-- realtime.messages에 쓰려면 권한이 필요해서 security definer로 돌려요.
-- realtime.send는 실패해도 경고만 남기고 원래 저장은 계속돼요.
create function private.broadcast_household_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_household_id uuid;
begin
  v_row := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  v_household_id := (v_row ->> case when tg_table_name = 'households' then 'id' else 'household_id' end)::uuid;
  if v_household_id is not null then
    perform realtime.send(
      jsonb_build_object('table', tg_table_name, 'op', lower(tg_op)),
      'change',
      'household:' || v_household_id::text,
      true
    );
  end if;
  return null;
end;
$$;

revoke all on function private.broadcast_household_change() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'households', 'household_members',
    'events', 'calendar_feeds', 'timetable_entries', 'supplies',
    'academy_schedules', 'chore_templates', 'chore_completions',
    'meals', 'list_items', 'memos', 'anniversaries', 'photos'
  ] loop
    execute format(
      'create trigger broadcast_household_change after insert or update or delete on public.%I '
      'for each row execute function private.broadcast_household_change()', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. realtime.messages RLS: 자기 가족 채널만 받기
-- ---------------------------------------------------------------------------
-- 보내기(insert) 정책은 만들지 않아요. 앱 사용자는 채널에 직접 보낼 수 없어요.
create policy household_channel_receive on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and private.can_receive_household_topic((select realtime.topic()))
  );
