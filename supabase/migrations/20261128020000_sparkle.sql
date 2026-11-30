-- Sparkle crops (Minnie OK 2026-11-27, docs/DECISIONS.md): every crop, seasonal ones too, can come
-- out of the harvest sparkling. Rolled on the server only. Base 2%, plus while the crop grew:
-- +1% per first-10 day, +0.5% per weather day, +2% through a Perfect day; +1% on a 7-day
-- streak; Som's green thumb +0.5% every 25 harvests (up to +3%); morning-pat dust +2% once;
-- capped at 15%, and the 40th harvest without one is sure. Sparkles sell ×3, fill a sparkle
-- Seed-dex (+20 coins the first time per crop) and answer the travelling merchant's order.
-- Stored as sparkle:<crop>:<quality>:<weather×100>, so orders and the factory (crop:…) never
-- spend one by accident. Mirrors content/game.ts SPARKLE + lib/game/sparkle.ts.

alter table public.game_state
  add column if not exists harvests integer not null default 0,
  add column if not exists sparkle_since integer not null default 0,
  add column if not exists sparkle_dust boolean not null default false,
  add column if not exists pat_on date;
-- Green thumb counts the harvests already made.
update public.game_state g
set harvests = (select count(*) from public.events e where e.user_id = g.user_id and e.type = 'harvest');

create table if not exists public.sparkle_dex (
  user_id uuid not null references auth.users (id) on delete cascade,
  crop_id text not null,
  first_on date not null,
  count integer not null default 1,
  primary key (user_id, crop_id)
);
alter table public.sparkle_dex enable row level security;
alter table public.sparkle_dex force row level security;
drop policy if exists "own rows: select" on public.sparkle_dex;
create policy "own rows: select" on public.sparkle_dex for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.sparkle_dex from anon, authenticated;
grant select on public.sparkle_dex to authenticated;

create table if not exists public.sparkle_orders (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  item_id text not null,
  coins integer not null,
  at timestamptz not null default now(),
  primary key (user_id, date)
);
alter table public.sparkle_orders enable row level security;
alter table public.sparkle_orders force row level security;
drop policy if exists "own rows: select" on public.sparkle_orders;
create policy "own rows: select" on public.sparkle_orders for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.sparkle_orders from anon, authenticated;
grant select on public.sparkle_orders to authenticated;

-- Tests only (service role, like season_clock): a fixed roll for one account, so harvests in
-- tests are repeatable. No row (every real account) = random().
create table if not exists public.sparkle_test_rolls (
  user_id uuid primary key references auth.users (id) on delete cascade,
  roll numeric not null check (roll >= 0 and roll < 1)
);
alter table public.sparkle_test_rolls enable row level security;
alter table public.sparkle_test_rolls force row level security;
drop policy if exists "own rows: select" on public.sparkle_test_rolls;
create policy "own rows: select" on public.sparkle_test_rolls for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.sparkle_test_rolls from anon, authenticated;
grant select on public.sparkle_test_rolls to authenticated;

-- The chance for this harvest (lib/game/sparkle sparkleChance).
create or replace function public._sparkle_chance(gs public.game_state, f10 integer, wdays integer, rainbow boolean)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when coalesce(gs.sparkle_since, 0) >= 39 then 1
    else least(0.15, round((0.02 + 0.01 * coalesce(f10, 0) + 0.005 * coalesce(wdays, 0)
      + case when rainbow then 0.02 else 0 end
      + case when coalesce(gs.streak, 0) >= 7 then 0.01 else 0 end
      + least(0.03, floor(coalesce(gs.harvests, 0) / 25.0) * 0.005)
      + case when coalesce(gs.sparkle_dust, false) then 0.02 else 0 end)::numeric, 3)) end
$$;
revoke all on function public._sparkle_chance(public.game_state, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public._sparkle_chance(public.game_state, integer, integer, boolean) to service_role;

-- About one wake-day in three, per person (stable for the day).
create or replace function public._sparkle_order_day(uid uuid, d date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  -- bigint first: abs() of the smallest integer hash would overflow (G7 SPK S4-5).
  select abs(hashtext(uid::text || ':' || d::text)::bigint) % 3 = 0
$$;
revoke all on function public._sparkle_order_day(uuid, date) from public, anon, authenticated;
grant execute on function public._sparkle_order_day(uuid, date) to service_role;

create or replace function public._plot_harvest(uid uuid, p public.plots, p_today date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  need smallint := public._crop_grow_days(p.crop_id);
  d date;
  growth integer := 0;
  weeds boolean := false;
  streak integer := 0;
  wilt integer := 0;
  rec_days integer := 0;
  f10_days integer := 0;
  rate_sum numeric := 0;
  rate_n integer := 0;
  wdays integer := 0;
  muts text[] := '{}';
  weather text[];
  lg public.block_logs;
  md text;
  r text;
  ripe boolean := false;
  dead boolean := false;
  score numeric;
  idx integer := 0;
  n_done integer;
begin
  if need is null or p.planted_on is null then
    return jsonb_build_object('ripe', false, 'dead', false, 'quality', 'normal', 'mult', 1, 'growth', 0);
  end if;
  d := greatest(p.planted_on, coalesce(p.harvested_on, p.planted_on)) + 1;
  while d <= p_today and not ripe and not dead loop
    weather := public._earned_mutations(uid, d - 1);
    select * into lg from public.block_logs where user_id = uid and date = d and block = p.slot;
    select mode into md from public.day_plans where user_id = uid and date = d;
    r := public._block_result(lg, md, d = p_today);
    if d < p_today and public._away_day(uid, d) then
      r := 'excused';
    end if;
    if r <> 'success' and coalesce(md, 'normal') = 'normal' and not coalesce(lg.miss_reason is not null, false)
       and not coalesce(lg.planned_deviation, false)
       and public._credited(uid, d, p.slot) then
      r := 'success';
    end if;
    if r in ('miss', 'partial') and p.slot = 'free' and public._late_night_planned(uid, d) then
      r := 'excused';
    end if;
    -- Rule B: a plot whose block wasn't tracked that day grows on every kept day (simulatePlot).
    if r <> 'success' and d < p_today and public._untracked_on(uid, p.slot, d) and coalesce(md, 'normal') = 'normal'
       and (exists (select 1 from public.wake_events
                    where user_id = uid and date = d and in_window and not backfilled)
            or exists (select 1 from public.ticket_grants
                       where user_id = uid and reason = 'night' and ref_date = d)) then
      r := 'success';
    end if;
    if r = 'success' and not weeds then
      growth := growth + 1;
      rec_days := rec_days + 1;
      if lg.id is not null and not lg.backfilled and lg.first10_at is not null then
        f10_days := f10_days + 1;
      end if;
      if lg.id is not null and lg.items_planned > 0 then
        n_done := case when jsonb_typeof(lg.items_done) = 'array' then jsonb_array_length(lg.items_done) else 0 end;
        rate_sum := rate_sum + least(1, n_done::numeric / lg.items_planned);
        rate_n := rate_n + 1;
      end if;
      muts := muts || weather;
      if cardinality(weather) > 0 then
        wdays := wdays + 1;
      end if;
      if growth >= need then
        ripe := true; -- a ready crop waits: this day's health no longer touches it
      end if;
    end if;
    -- The day's health (lib/game farmDay): today is open; Vacation/Sick pauses; one live anchor
    -- keeps the day; live check-ins with neither anchor miss it; anything else is a quiet day.
    if not ripe and d < p_today and coalesce(md, 'normal') = 'normal' then
      if exists (select 1 from public.wake_events
                 where user_id = uid and date = d and in_window and not backfilled)
         or exists (select 1 from public.ticket_grants
                    where user_id = uid and reason = 'night' and ref_date = d) then
        streak := 0;
        weeds := false;
      elsif exists (select 1 from public.block_logs b
                    where b.user_id = uid and b.date = d and not b.backfilled
                      and (b.started_at is not null or b.first10_at is not null
                           or (jsonb_typeof(b.items_done) = 'array'
                               and jsonb_array_length(b.items_done) > 0))) then
        streak := streak + 1;
        if streak >= 2 then
          weeds := true;
        end if;
        if streak % 3 = 0 then
          wilt := wilt + 1;
        end if;
        if streak >= 5 then
          dead := true;
        end if;
      end if;
    end if;
    d := d + 1;
  end loop;
  -- Quality (lib/game qualityOf): first-10 rate, averaged with the checklist rate; +5% per star
  -- above 1; one step down per wilt.
  if rec_days = 0 then
    score := 0;
  else
    score := f10_days::numeric / rec_days;
    if rate_n > 0 then
      score := (score + rate_sum / rate_n) / 2;
    end if;
    score := least(1, score + greatest(0, p.star - 1) * 0.05);
  end if;
  if score >= 0.4 then idx := 1; end if;
  if score >= 0.7 then idx := 2; end if;
  if score >= 0.9 then idx := 3; end if;
  idx := greatest(0, idx - wilt);
  return jsonb_build_object(
    'ripe', ripe,
    'dead', dead,
    'growth', growth,
    'f10', f10_days,
    'wdays', wdays,
    'rainbow', 'rainbow' = any(muts),
    'quality', (array['normal', 'silver', 'gold', 'prismatic'])[idx + 1],
    'mult', public._mutation_multiplier(muts));
end $$;
revoke all on function public._plot_harvest(uuid, public.plots, date) from public, anon, authenticated;

create or replace function public._sell_price(p_item text, p_stall integer, p_season numeric)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  parts text[] := string_to_array(p_item, ':');
  stall numeric := 1 + 0.1 * p_stall;
  season numeric := coalesce(p_season, 1);
  base integer;
  q numeric;
  m numeric := 1;
begin
  if parts[1] = 'product' and array_length(parts, 1) = 2 then
    base := (public._factory_catalog() -> 'recipes' -> parts[2] ->> 'price')::integer;
    if base is null then
      return null;
    end if;
    return round(base * stall);
  end if;
  if parts[1] = 'produce' and array_length(parts, 1) = 2 then
    base := case parts[2] when 'egg' then 4 when 'golden_egg' then 20 when 'milk' then 6
                          when 'wool' then 6 when 'truffle' then 12 when 'gift' then 15 end;
    return round(base * stall);
  end if;
  -- A sparkle crop (sparkle:<crop>:<quality>:<weather×100>): ×3 the same crop's price.
  if parts[1] = 'sparkle' then
    if array_length(parts, 1) <> 4 then
      return null;
    end if;
    return 3 * public._sell_price('crop:' || parts[2] || ':' || parts[3] || ':' || parts[4], p_stall, p_season);
  end if;
  if parts[1] <> 'crop' then
    return null;
  end if;
  base := public._sell_base(public._crop_rarity(parts[2]));
  if base is null then
    return null;
  end if;
  if array_length(parts, 1) = 2 then
    return round(base * stall * season);
  end if;
  if array_length(parts, 1) <> 4 or parts[4] !~ '^\d+$' then
    return null;
  end if;
  q := case parts[3] when 'normal' then 1 when 'silver' then 1.25 when 'gold' then 1.5 when 'prismatic' then 2 end;
  if q is null then
    return null;
  end if;
  m := least(parts[4]::numeric / 100, 4);
  return round(base * q * m * stall * season);
end $$;

create or replace function public._season_mult(p_item text, p_day date)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when split_part(p_item, ':', 1) in ('crop', 'sparkle')
                   and split_part(p_item, ':', 2) = public._season_market_on(p_day)
              then 1.5 else 1 end::numeric
$$;

create or replace function public.harvest_plot(p_slot text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  p public.plots;
  day date;
  regrow boolean;
  h jsonb;
  item text;
  gs public.game_state;
  chance numeric;
  shiny boolean;
  first_kind boolean := false;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into p from public.plots where user_id = uid and slot = p_slot for update;
  if not found or p.crop_id is null then
    raise exception 'nothing to harvest' using errcode = 'P0002';
  end if;
  day := public._wake_day(uid);
  h := public._plot_harvest(uid, p, day);
  if not (h ->> 'ripe')::boolean then
    raise exception 'not ripe yet' using errcode = '22023';
  end if;
  regrow := public._crop_regrows(p.crop_id);
  if regrow then
    update public.plots set harvested_on = day, state = 'growing' where id = p.id;
  else
    update public.plots
    set crop_id = null, planted_on = null, harvested_on = null, growth_days = 0, quality = 'normal',
        mutations = '{}', weeds = false, wilt_level = 0, state = 'empty'
    where id = p.id;
  end if;
  -- Sparkle (Minnie OK 2026-11-27): rolled here, never on the client. The chance grows with the
  -- habits the crop grew through (lib/game/sparkle), and the 40th harvest without one is sure.
  select * into gs from public.game_state where user_id = uid for update;
  chance := public._sparkle_chance(gs, (h ->> 'f10')::integer, (h ->> 'wdays')::integer,
                                   coalesce((h ->> 'rainbow')::boolean, false));
  shiny := coalesce((select roll from public.sparkle_test_rolls where user_id = uid), random()) < chance;
  item := case when shiny then 'sparkle:' else 'crop:' end || p.crop_id || ':' || (h ->> 'quality') || ':'
          || round((h ->> 'mult')::numeric * 100)::integer;
  update public.game_state
  set harvests = harvests + 1,
      sparkle_since = case when shiny then 0 else sparkle_since + 1 end,
      sparkle_dust = false
  where user_id = uid;
  if shiny then
    insert into public.sparkle_dex (user_id, crop_id, first_on) values (uid, p.crop_id, day)
    on conflict (user_id, crop_id) do update set count = public.sparkle_dex.count + 1
    returning (xmax = 0) into first_kind;
    if first_kind then
      update public.game_state set coins = coins + 20 where user_id = uid;
    end if;
  end if;
  insert into public.inventory (user_id, item_id, qty)
  values (uid, item, 1)
  on conflict (user_id, item_id) do update set qty = public.inventory.qty + 1;
  insert into public.events (user_id, type, payload)
  values (uid, 'harvest', jsonb_build_object('slot', p_slot, 'crop', p.crop_id, 'date', day, 'regrow', regrow,
                                             'quality', h ->> 'quality', 'mult', (h ->> 'mult')::numeric,
                                             'sparkle', shiny, 'chance', chance));
  return jsonb_build_object('crop', p.crop_id, 'regrow', regrow, 'date', day,
                            'quality', h ->> 'quality', 'mult', (h ->> 'mult')::numeric, 'item', item,
                            'sparkle', shiny, 'first_kind', first_kind, 'chance', chance);
end $$;
revoke all on function public.harvest_plot(text) from public, anon;
grant execute on function public.harvest_plot(text) to authenticated;

create or replace function public.market_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date;
  sd date;
  stall integer;
  wk date;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  today := public._wake_day(uid);
  sd := public._season_day(uid);
  wk := today - ((extract(isodow from today)::integer) - 1);
  stall := public._upgrade_level(uid, 'stall');
  return jsonb_build_object(
    'today', today,
    'coins', coalesce((select coins from public.game_state where user_id = uid), 0),
    'levels', jsonb_build_object(
      'stall', stall,
      'barn', public._upgrade_level(uid, 'barn'),
      'house', public._upgrade_level(uid, 'house')),
    'shelf', coalesce((select jsonb_agg(jsonb_build_object(
                                 'item', i.item_id, 'qty', i.qty,
                                 'price', public._sell_price(i.item_id, stall, public._season_mult(i.item_id, sd)),
                                 'season', public._season_mult(i.item_id, sd))
                                        order by i.item_id)
                       from public.inventory i
                       where i.user_id = uid and i.qty > 0
                         and public._sell_price(i.item_id, stall) is not null), '[]'::jsonb),
    'seeds', (select jsonb_agg(jsonb_build_object('crop', c, 'price', public._seed_price(c)))
              from unnest(public._seed_offers(uid, today)) c),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
                          'slot', o.slot, 'crop', o.crop_id, 'qty', o.qty, 'coins', o.coins,
                          'done', exists (select 1 from public.order_deliveries x
                                          where x.user_id = uid and x.date = today and x.slot = o.slot))
                          order by o.slot)
                        from public._orders(uid, today) o), '[]'::jsonb),
    -- Sparkle crops: the travelling merchant's order for one, on about one day in three.
    'sparkle_order', case when public._sparkle_order_day(uid, today) then jsonb_build_object(
                       'coins', 100,
                       'done', exists (select 1 from public.sparkle_orders s
                                       where s.user_id = uid and s.date = today)) end,
    'exchange', jsonb_build_object(
      'price', 150, 'max', 2,
      'used', (select count(*) from public.ticket_exchanges where user_id = uid and week_start = wk)));
end $$;

-- The travelling merchant takes one sparkle crop (the cheapest) for 100 coins, once that day.
create or replace function public.deliver_sparkle_order()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date;
  inv record;
  left_coins integer;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- One stock change at a time per user (selling races for the same item, G7 ECON E1).
  perform 1 from public.game_state where user_id = uid for update;
  today := public._wake_day(uid);
  if not public._sparkle_order_day(uid, today) then
    raise exception 'no order today' using errcode = '22023';
  end if;
  select item_id, qty into inv from public.inventory
  where user_id = uid and qty > 0 and item_id like 'sparkle:%'
  order by public._sell_price(item_id, 0), item_id
  limit 1
  for update;
  if not found then
    raise exception 'no sparkle crop' using errcode = 'P0001';
  end if;
  begin
    insert into public.sparkle_orders (user_id, date, item_id, coins) values (uid, today, inv.item_id, 100);
  exception when unique_violation then
    raise exception 'already delivered' using errcode = 'P0001';
  end;
  update public.inventory set qty = qty - 1, updated_at = now() where user_id = uid and item_id = inv.item_id;
  update public.game_state set coins = coins + 100 where user_id = uid returning coins into left_coins;
  insert into public.events (user_id, type, payload)
  values (uid, 'sparkle_order_delivered', jsonb_build_object('item', inv.item_id, 'coins', 100));
  return jsonb_build_object('coins', left_coins, 'earned', 100, 'item', inv.item_id);
end $$;
revoke all on function public.deliver_sparkle_order() from public, anon;
grant execute on function public.deliver_sparkle_order() to authenticated;

-- The morning pat (from Country Life's daily pat, Minnie 2026-11-27): once a wake-day, after a live
-- "I'm up", Som gives a small gift: 30% sparkle dust (+2% on the next harvest), else 5 coins.
create or replace function public.pat_som()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date;
  gs public.game_state;
  dust boolean;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  today := public._wake_day(uid);
  if not exists (select 1 from public.wake_events where user_id = uid and date = today and not backfilled) then
    raise exception 'press I''m up first' using errcode = 'P0001';
  end if;
  select * into gs from public.game_state where user_id = uid for update;
  if gs.pat_on >= today then
    return jsonb_build_object('already', true);
  end if;
  -- The test hook keeps it repeatable in tests (rolls ≥ 0.3 = coins); real accounts: random().
  dust := coalesce((select roll from public.sparkle_test_rolls where user_id = uid), random()) < 0.3;
  -- Dust doesn't stack (one +2% per harvest): with some already waiting, the gift is the coins
  -- (G7 SPK S3-2), so a pat always gives something.
  dust := dust and not coalesce(gs.sparkle_dust, false);
  update public.game_state
  set pat_on = today,
      sparkle_dust = sparkle_dust or dust,
      coins = coins + case when dust then 0 else 5 end
  where user_id = uid;
  insert into public.events (user_id, type, payload)
  values (uid, 'som_patted', jsonb_build_object('gift', case when dust then 'dust' else 'coins' end));
  return jsonb_build_object('already', false, 'gift', case when dust then 'dust' else 'coins' end,
                            'coins', case when dust then 0 else 5 end);
end $$;
revoke all on function public.pat_som() from public, anon;
grant execute on function public.pat_som() to authenticated;

-- Events only the server writes (G7 SPK S3-1): the sparkle ones, plus six that later migrations
-- write but never added here (tracked blocks, farm yard, invites). No client code writes any of them.
drop policy if exists "own rows: insert" on public.events;
create policy "own rows: insert" on public.events for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and type not in ('ticket_granted', 'wake_pressed', 'wake_backfilled', 'night_ritual_completed',
                     'gacha_pull', 'coins_granted', 'essence_granted', 'egg_hatched', 'harvest',
                     'seed_planted', 'decor_bought', 'star_up', 'unlock_granted',
                     'exercise_logged', 'animal_petted', 'produce_collected', 'animal_fed',
                     'days_settled', 'weekly_review_done',
                     'produce_sold', 'seed_bought', 'ticket_exchanged', 'upgrade_bought',
                     'order_delivered', 'reward_redeemed',
                     'seasonal_order_delivered', 'wish_floated', 'story_seen',
                     'cafe_order', 'cafe_card', 'coffee_answered', 'coffee_cup_added',
                     'push_subscribed', 'ics_link_made',
                     'share_link_made', 'share_link_off', 'booking_requested', 'booking_answered',
                     'machine_bought', 'machine_upgraded', 'job_started', 'jobs_collected',
                     'decor_placed', 'decor_stored', 'invite_link_created', 'invite_claimed', 'invite_paid',
                     'block_tracked_set', 'som_patted', 'sparkle_order_delivered')
  );
