-- Seasonal crops stay seasonal (STORY-R7, Minnie OK 2026-11-30, option a). Before this, a seasonal
-- seed bought in its planting season could be planted in any month, and a seasonal plant regrew
-- forever, so "seasonal" meant nothing after the first year. Now:
--   * a seasonal seed plants only in its month (any day of it; the shop sells it days 1–14);
--     out of season planting is refused and the seed stays in the inventory for next year;
--   * a seasonal plant regrows only while its month lasts, and only in the season it was planted
--     in; the harvest after that is its last.
-- Mirrors lib/game/seasonal inSeasonOn / regrowsOn (tests/integration/seasonal-in-season.test.ts).
-- The calendar date is _season_day (the user's wake-day, or the service-role test clock).

-- Is this crop in season on this date? Non-seasonal crops always are.
create or replace function public._in_season(p_crop text, p_day date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(public._season_month(p_crop) = extract(month from p_day)::integer, true)
$$;
revoke all on function public._in_season(text, date) from public, anon, authenticated;

-- Does a plant regrow after a harvest on p_day? Its crop regrows, it's in season, and (for a
-- seasonal crop) its growth started (p_since: planted or last harvested) in this same season: a
-- plant left ripe until next year's month doesn't start a new season (G7 SEAS-1).
-- Mirrors lib/game/seasonal regrowsOn.
create or replace function public._regrows_on(p_crop text, p_since date, p_day date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select public._crop_regrows(p_crop) and public._in_season(p_crop, p_day)
         and (public._season_month(p_crop) is null
              or public._season_year(p_crop, p_since) = public._season_year(p_crop, p_day))
$$;
revoke all on function public._regrows_on(text, date, date) from public, anon, authenticated;


create or replace function public.plant_seed(p_slot text, p_crop text, p_replace boolean default false)
returns public.plots
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  p public.plots;
  day date;
  replaced text;
  crop_star smallint;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_slot not in ('down', 'sleep', 'wake', 'focus', 'work', 'gradation', 'free') then
    raise exception 'unknown plot' using errcode = '22023';
  end if;
  if public._crop_grow_days(p_crop) is null then
    raise exception 'unknown seed' using errcode = '22023';
  end if;
  select * into p from public.plots where user_id = uid and slot = p_slot for update;
  if not found then
    raise exception 'no such plot' using errcode = 'P0002';
  end if;
  if not public._in_season(p_crop, public._season_day(uid)) then
    raise exception 'out of season' using errcode = '22023';
  end if;
  if p.crop_id is not null and not p_replace then
    raise exception 'plot in use' using errcode = '23505';
  end if;
  if not public._starter_crop(p_crop) then
    update public.inventory set qty = qty - 1
    where user_id = uid and item_id = 'seed:' || p_crop and qty > 0;
    if not found then
      raise exception 'seed not available' using errcode = '42501';
    end if;
  end if;
  select star into crop_star from public.seed_dex where user_id = uid and crop_id = p_crop;
  replaced := p.crop_id;
  day := public._wake_day(uid);
  update public.plots
  set crop_id = p_crop, star = coalesce(crop_star, 1), planted_on = day, harvested_on = null,
      growth_days = 0, quality = 'normal', mutations = '{}', weeds = false, wilt_level = 0,
      state = 'growing'
  where id = p.id
  returning * into p;
  insert into public.events (user_id, type, payload)
  values (uid, 'seed_planted',
          jsonb_build_object('slot', p_slot, 'crop', p_crop, 'date', day, 'replaced', replaced));
  return p;
end $$;
revoke all on function public.plant_seed(text, text, boolean) from public, anon;
grant execute on function public.plant_seed(text, text, boolean) to authenticated;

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
  -- A seasonal plant regrows only in its month (STORY-R7).
  regrow := public._regrows_on(p.crop_id, coalesce(p.harvested_on, p.planted_on), public._season_day(uid));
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
