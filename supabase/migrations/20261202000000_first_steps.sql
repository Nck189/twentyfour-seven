-- First steps with Som (Minnie 2026-11-30: the tutorial should teach by doing, not be skippable
-- text). What a new account has already done, for the quest card on Today: each answer comes from
-- facts only the server writes (plots, check-ins, ticket grants, events), so the card can't be
-- ticked by hand. Read-only; no rewards here (each step's reward is the game's own).
create or replace function public.first_steps()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'plant', exists (select 1 from public.plots p where p.user_id = auth.uid() and p.crop_id is not null)
             or exists (select 1 from public.events e where e.user_id = auth.uid() and e.type = 'seed_planted'),
    'first10', exists (select 1 from public.block_logs l
                       where l.user_id = auth.uid() and l.first10_at is not null and not l.backfilled),
    'capsule', exists (select 1 from public.events e where e.user_id = auth.uid() and e.type = 'gacha_pull'),
    -- A ritual done counts, on time or late (the ticket only comes on time; G7 TUT S3-2).
    'night', exists (select 1 from public.events e where e.user_id = auth.uid() and e.type = 'night_ritual_completed')
             or exists (select 1 from public.ticket_grants g where g.user_id = auth.uid() and g.reason = 'night'),
    'wake', exists (select 1 from public.ticket_grants g where g.user_id = auth.uid() and g.reason = 'sunrise'),
    'harvest', exists (select 1 from public.events e where e.user_id = auth.uid() and e.type = 'harvest'),
    'since', (select p.created_at from public.profiles p where p.user_id = auth.uid())
  )
  where auth.uid() is not null
$$;
revoke all on function public.first_steps() from public, anon;
grant execute on function public.first_steps() to authenticated;

-- Four more first-time tips (the confusion audit: weather, quality, market, seed-dex). Existing
-- accounts see them once too: they explain things those accounts may never have had explained.
alter table public.profiles drop constraint if exists profiles_tips_seen_known;
alter table public.profiles add constraint profiles_tips_seen_known
  check (tips_seen <@ array['wake', 'first10', 'night', 'exercise', 'streak', 'plan', 'plots', 'capsule',
                            'weather', 'quality', 'market', 'seeddex']
         and cardinality(tips_seen) <= 12);
