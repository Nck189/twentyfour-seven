-- Block Clock notifications (Minnie OK 2026-11-30): every notification says what's on now, until
-- when, and what's next. New kinds: "ending" (10 min before a block of an hour or more ends, with
-- what's next) and "halfway" (full mode only). A frequency mode (calm / balanced / full, balanced
-- by default). Reminders are replaced one wake-day at a time, so tomorrow's, planned by the server
-- overnight (/api/push-plan), survive Today re-planning today. The server also re-checks the mode,
-- a block set aside ("Not today") or finished, and a Vacation/Sick day before sending.

alter table public.profiles
  add column if not exists push_ending boolean not null default true,
  add column if not exists push_mode text not null default 'balanced'
    check (push_mode in ('calm', 'balanced', 'full'));
grant update (push_ending, push_mode) on public.profiles to authenticated;

alter table public.push_schedule drop constraint if exists push_schedule_kind_check;
alter table public.push_schedule add constraint push_schedule_kind_check
  check (kind in ('block_start', 'first10', 'ending', 'halfway', 'wake', 'night'));

-- One wake-day's reminders for one person (validated: at most 24, known kinds, within 36 h).
create or replace function public._set_push_schedule(uid uuid, p_items jsonb, p_day date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
  v_day date := p_day;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 24 then
    raise exception 'at most 24 reminders' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) i
             where (i ->> 'fire_at')::timestamptz > now() + interval '36 hours') then
    raise exception 'reminders must be within the next 36 hours' using errcode = '22023';
  end if;
  -- Without a day (an older app still open): the day its block reminders are for. With none (only
  -- tomorrow's "I'm up", e.g. opened at night), nothing is replaced: the server's plan for tomorrow
  -- stays (G7 NOTI S3-3).
  if v_day is null then
    select min((i ->> 'day')::date) into v_day
    from jsonb_array_elements(p_items) i where i ->> 'kind' <> 'wake';
  end if;
  if v_day is not null then
    delete from public.push_schedule
    where user_id = uid and sent_at is null and fire_at > now() and day = v_day;
  end if;
  -- Housekeeping and a daily cap, so one account can't flood the shared queue (G7 R2-1).
  delete from public.push_schedule where user_id = uid and fire_at < now() - interval '2 days';
  if (select count(*) from public.push_schedule s
      where s.user_id = uid and s.fire_at > now() - interval '24 hours'
        and not exists (select 1 from jsonb_array_elements(p_items) i where i ->> 'ref' = s.ref))
     + (select count(*) from jsonb_array_elements(p_items) i where (i ->> 'fire_at')::timestamptz > now()) > 60 then
    raise exception 'too many reminders today' using errcode = '22023';
  end if;
  insert into public.push_schedule (user_id, ref, kind, day, block, fire_at, title, body)
  select uid, i ->> 'ref', i ->> 'kind', (i ->> 'day')::date, i ->> 'block',
         (i ->> 'fire_at')::timestamptz, i ->> 'title', coalesce(i ->> 'body', '')
  from jsonb_array_elements(p_items) i
  -- One that became due while uploading is dropped, not the whole plan (G7 R-M11-3).
  where (i ->> 'fire_at')::timestamptz > now()
  on conflict (user_id, ref) do update
    set kind = excluded.kind, day = excluded.day, block = excluded.block, fire_at = excluded.fire_at,
        title = excluded.title, body = excluded.body
    where public.push_schedule.sent_at is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public._set_push_schedule(uuid, jsonb, date) from public, anon, authenticated;

-- From Today (the signed-in person).
drop function if exists public.set_push_schedule(jsonb);
create or replace function public.set_push_schedule(p_items jsonb, p_day date default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  return public._set_push_schedule(auth.uid(), p_items, p_day);
end $$;
revoke all on function public.set_push_schedule(jsonb, date) from public, anon;
grant execute on function public.set_push_schedule(jsonb, date) to authenticated;

-- From the server's nightly planner (service role only).
create or replace function public.set_push_schedule_for(p_user uuid, p_items jsonb, p_day date)
returns integer
language sql
security definer
set search_path = ''
as $$
  select public._set_push_schedule(p_user, p_items, p_day)
$$;
revoke all on function public.set_push_schedule_for(uuid, jsonb, date) from public, anon, authenticated;
grant execute on function public.set_push_schedule_for(uuid, jsonb, date) to service_role;

-- Still wanted and still relevant (checked when sending, so a change after planning counts):
-- the kind is switched on and the mode includes it; a block already started, finished or set
-- aside, an "I'm up" already pressed or a Night ritual already done make their reminder moot;
-- a Vacation/Sick day has no block reminders.
create or replace function public._push_wanted(uid uuid, p_kind text, p_day date, p_block text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with p as (select * from public.profiles where user_id = uid),
  l as (select * from public.block_logs where user_id = uid and date = p_day and block = p_block),
  normal_day as (
    select not exists (select 1 from public.day_plans d
                       where d.user_id = uid and d.date = p_day and d.mode <> 'normal') as ok
  )
  select coalesce((
    select case p_kind
      when 'block_start' then p.push_block_start
        and (p.push_mode = 'full' or (p.push_mode = 'balanced' and p_block <> 'free')
             or (p.push_mode = 'calm' and p_block = 'focus'))
        and (select ok from normal_day)
        and not exists (select 1 from l where l.started_at is not null or l.planned_deviation)
      when 'first10' then p.push_first10 and p.push_mode <> 'calm'
        and (select ok from normal_day)
        and not exists (select 1 from l where l.started_at is not null or l.planned_deviation)
      when 'ending' then p.push_ending and p.push_mode <> 'calm'
        and (p.push_mode = 'full' or p_block <> 'free')
        and (select ok from normal_day)
        and not exists (select 1 from l where l.closed_at is not null or l.planned_deviation)
      when 'halfway' then p.push_ending and p.push_mode = 'full'
        and (select ok from normal_day)
        and not exists (select 1 from l where l.closed_at is not null or l.planned_deviation)
      when 'wake' then p.push_wake
        and not exists (select 1 from public.wake_events w where w.user_id = uid and w.date = p_day)
      when 'night' then p.push_night
        and not exists (select 1 from public.events e
                        where e.user_id = uid and e.type = 'night_ritual_completed'
                          and e.payload ->> 'date' = p_day::text)
      else false
    end
    from p), false)
$$;
revoke all on function public._push_wanted(uuid, text, date, text) from public, anon, authenticated;

-- Who the nightly planner plans for: people with a device (service role only).
create or replace function public.push_planner_users()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct user_id from public.push_subscriptions
$$;
revoke all on function public.push_planner_users() from public, anon, authenticated;
grant execute on function public.push_planner_users() to service_role;
