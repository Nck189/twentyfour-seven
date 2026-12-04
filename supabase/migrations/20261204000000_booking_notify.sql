-- A notification for a new time request (R-M12-11). Before this, a request on the share link sat
-- in More until the owner happened to look. Now the share server action asks `notify_booking`
-- for one notification per request (its text built in the owner's language, after their quiet
-- hours), the More tab shows a count, and a switch in Notifications turns it off.
--   * profiles.push_booking (on by default);
--   * push_schedule gains the 'booking' kind (ref 'booking:<request id>');
--   * the per-day re-planning (Today, the nightly planner) leaves booking rows alone, and they
--     don't count toward the daily reminder cap (request_slot already limits them; G7 BOOK-2);
--   * when sending, a booking notification is wanted only while its own request still waits and
--     hasn't ended, and the switch is on (G7 BOOK-1).

alter table public.profiles add column if not exists push_booking boolean not null default true;
grant update (push_booking) on public.profiles to authenticated;

alter table public.push_schedule drop constraint if exists push_schedule_kind_check;
alter table public.push_schedule add constraint push_schedule_kind_check
  check (kind in ('block_start', 'first10', 'ending', 'halfway', 'wake', 'night', 'booking'));

-- Service role only (the share server action): queue one notification for a pending request.
create or replace function public.notify_booking(p_id uuid, p_title text, p_body text, p_fire_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.booking_requests;
begin
  select * into r from public.booking_requests b where b.id = p_id;
  if not found or r.status <> 'pending' then
    return false;
  end if;
  if not exists (select 1 from public.push_subscriptions d where d.user_id = r.user_id)
     or not coalesce((select p.push_booking from public.profiles p where p.user_id = r.user_id), true) then
    return false;
  end if;
  if char_length(coalesce(p_title, '')) not between 1 and 80 or char_length(coalesce(p_body, '')) > 200 then
    raise exception 'title 1–80, body up to 200' using errcode = '22023';
  end if;
  insert into public.push_schedule (user_id, ref, kind, day, block, fire_at, title, body)
  values (r.user_id, 'booking:' || r.id, 'booking', r.day, null,
          least(greatest(coalesce(p_fire_at, now()), now()), now() + interval '24 hours'),
          p_title, coalesce(p_body, ''))
  on conflict (user_id, ref) do nothing;
  return true;
end $$;
revoke all on function public.notify_booking(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.notify_booking(uuid, text, text, timestamptz) to service_role;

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
    where user_id = uid and sent_at is null and fire_at > now() and day = v_day
      and kind <> 'booking'; -- a time request isn't part of the day's plan
  end if;
  -- Housekeeping and a daily cap, so one account can't flood the shared queue (G7 R2-1).
  delete from public.push_schedule where user_id = uid and fire_at < now() - interval '2 days';
  if (select count(*) from public.push_schedule s
      where s.user_id = uid and s.fire_at > now() - interval '24 hours'
        and s.kind <> 'booking' -- bounded by request_slot's own limits (G7 BOOK-2)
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
      when 'booking' then p.push_booking
        and exists (select 1 from public.booking_requests b
                    where b.user_id = uid and b.day = p_day and b.status = 'pending' and b.end_at > now())
      else false
    end
    from p), false)
$$;
revoke all on function public._push_wanted(uuid, text, date, text) from public, anon, authenticated;

-- A booking notification is still wanted only while its own request waits (G7 BOOK-1: the per-day
-- check in _push_wanted can't tell two requests on one day apart). Every other kind: true.
create or replace function public._booking_open(uid uuid, p_kind text, p_ref text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_kind <> 'booking' or exists (
    select 1 from public.booking_requests b
    where b.user_id = uid and b.id::text = substr(p_ref, 9)
      and b.status = 'pending' and b.end_at > now())
$$;
revoke all on function public._booking_open(uuid, text, text) from public, anon, authenticated;

create or replace function public.push_due(p_limit integer default 500)
returns table (user_id uuid, ref text, title text, body text, endpoint text, p256dh text, auth text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.user_id, s.ref, s.title, s.body, d.endpoint, d.p256dh, d.auth
  from public.push_schedule s
  join public.push_subscriptions d on d.user_id = s.user_id
  where s.sent_at is null
    and s.fire_at <= now() and s.fire_at > now() - interval '15 minutes'
    and public._push_wanted(s.user_id, s.kind, s.day, s.block)
    and public._booking_open(s.user_id, s.kind, s.ref)
  order by s.fire_at
  limit p_limit
$$;
revoke all on function public.push_due(integer) from public, anon, authenticated;
grant execute on function public.push_due(integer) to service_role;

create or replace function public.push_claim(p_limit integer default 200)
returns table (user_id uuid, ref text, title text, body text, endpoint text, p256dh text, auth text)
language sql
volatile
security definer
set search_path = ''
as $$
  -- Fair: at most 30 per user per run, oldest first, only users with a device (G7 R2-1).
  with candidates as (
    select s.user_id, s.ref,
           row_number() over (partition by s.user_id order by s.fire_at) as rn
    from public.push_schedule s
    where s.sent_at is null
      and s.fire_at <= now() and s.fire_at > now() - interval '15 minutes'
      and exists (select 1 from public.push_subscriptions d where d.user_id = s.user_id)
  ), picked as (
    select s.user_id, s.ref
    from public.push_schedule s
    join candidates c on c.user_id = s.user_id and c.ref = s.ref and c.rn <= 30
    where s.sent_at is null
    order by s.fire_at
    limit p_limit
    for update of s skip locked
  ), claimed as (
    update public.push_schedule s set sent_at = now()
    from picked
    where s.user_id = picked.user_id and s.ref = picked.ref
    returning s.user_id, s.ref, s.kind, s.day, s.block, s.title, s.body
  )
  select c.user_id, c.ref, c.title, c.body, d.endpoint, d.p256dh, d.auth
  from claimed c
  join public.push_subscriptions d on d.user_id = c.user_id
  where public._push_wanted(c.user_id, c.kind, c.day, c.block)
    and public._booking_open(c.user_id, c.kind, c.ref)
$$;
revoke all on function public.push_claim(integer) from public, anon, authenticated;
grant execute on function public.push_claim(integer) to service_role;
