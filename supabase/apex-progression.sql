-- =====================================================================
-- APEX 5.6 — Progression 2.0: Apex Credits, challenges, Apex Store
--
-- Run AFTER apex-schema.sql (SQL Editor → New query → paste → Run).
-- Safe to run again: nothing is dropped; the catalogue and challenge list
-- are updated in place.
--
-- The rules that keep credits honest
--   * The balance lives only here. Players cannot write any of these tables.
--   * Credits are only ever added by the server, after it has checked the
--     challenge against the player's own synced records, and every change is
--     a ledger row with the balance after it.
--   * A challenge can be claimed once per day / week / lifetime (a unique
--     key), so a reward can never be paid twice, even by two devices at once.
--   * Purchases lock the wallet row, check the price and ownership, and
--     write the item and the ledger row in one transaction.
--
-- 5.7: this file now also holds the 5.7 rewards repair (every value in a
-- synced record is read safely, so one malformed record can no longer stop
-- the Rewards page loading; each challenge is measured on its own) and Tests
-- and Tasks as reward areas. Re-run the whole file to upgrade: no wallet,
-- ledger row, claim, purchase or synced record is changed.
--
-- What the server cannot know: whether a logged study session or workout
-- really happened. Records are self-reported, so challenges are capped
-- (per record and per day) to keep made-up entries from paying much.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. TABLES
-- ---------------------------------------------------------------------
create table if not exists public.wallets (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  balance          int  not null default 0 check (balance >= 0),
  grant_claimed_at timestamptz,
  updated_at       timestamptz not null default now()
);

create table if not exists public.credit_ledger (
  id            bigserial primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  amount        int  not null check (amount <> 0),
  balance_after int  not null check (balance_after >= 0),
  kind          text not null check (kind in ('challenge', 'milestone', 'grant', 'purchase')),
  ref           text not null,
  note          text,
  created_at    timestamptz not null default now(),
  unique (user_id, kind, ref)
);
create index if not exists credit_ledger_user_time on public.credit_ledger (user_id, created_at desc);

create table if not exists public.store_items (
  id               text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  kind             text not null check (kind in ('theme', 'style', 'icon', 'analytics')),
  name             text not null,
  description      text not null,
  price            int  not null default 0 check (price >= 0),
  purchasable      boolean not null default true,
  unlock_level     int check (unlock_level between 2 and 999),
  unlock_milestone text,
  sort             int not null default 0,
  active           boolean not null default true
);

create table if not exists public.owned_items (
  user_id     uuid not null references auth.users (id) on delete cascade,
  item_id     text not null references public.store_items (id),
  how         text not null check (how in ('purchase', 'level', 'milestone')),
  acquired_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

create table if not exists public.challenge_defs (
  id          text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  cadence     text not null check (cadence in ('daily', 'weekly', 'milestone')),
  domain      text not null check (domain in ('study', 'fitness', 'habits', 'tests', 'tasks')),
  title       text not null,
  description text not null,
  metric      text not null,
  target      numeric not null check (target > 0),
  difficulty  text not null check (difficulty in ('easy', 'medium', 'hard', 'elite')),
  reward      int  not null check (reward between 1 and 500),
  unlocks     text references public.store_items (id),
  sort        int  not null default 0,
  active      boolean not null default true
);

-- 5.7: a project created with 5.6 has the older three-area check; widen it.
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'challenge_defs_domain_check' and conrelid = 'public.challenge_defs'::regclass) then
    alter table public.challenge_defs drop constraint challenge_defs_domain_check;
  end if;
  alter table public.challenge_defs add constraint challenge_defs_domain_check
    check (domain in ('study', 'fitness', 'habits', 'tests', 'tasks'));
end $$;

create table if not exists public.challenge_claims (
  user_id      uuid not null references auth.users (id) on delete cascade,
  challenge_id text not null references public.challenge_defs (id),
  period       text not null,
  value        numeric not null,
  reward       int not null,
  claimed_at   timestamptz not null default now(),
  primary key (user_id, challenge_id, period)
);

-- Row level security: players may READ their own rows; nobody writes directly.
alter table public.wallets          enable row level security;
alter table public.credit_ledger    enable row level security;
alter table public.store_items      enable row level security;
alter table public.owned_items      enable row level security;
alter table public.challenge_defs   enable row level security;
alter table public.challenge_claims enable row level security;

drop policy if exists "wallet: read own" on public.wallets;
create policy "wallet: read own" on public.wallets for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "ledger: read own" on public.credit_ledger;
create policy "ledger: read own" on public.credit_ledger for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "owned: read own" on public.owned_items;
create policy "owned: read own" on public.owned_items for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "claims: read own" on public.challenge_claims;
create policy "claims: read own" on public.challenge_claims for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "store: anyone reads" on public.store_items;
create policy "store: anyone reads" on public.store_items for select to anon, authenticated using (active);
drop policy if exists "challenges: anyone reads" on public.challenge_defs;
create policy "challenges: anyone reads" on public.challenge_defs for select to anon, authenticated using (active);

revoke insert, update, delete on public.wallets, public.credit_ledger, public.store_items,
       public.owned_items, public.challenge_defs, public.challenge_claims from anon, authenticated;
revoke select on public.wallets, public.credit_ledger, public.owned_items, public.challenge_claims from anon;
grant select on public.store_items, public.challenge_defs to anon, authenticated;
grant select on public.wallets, public.credit_ledger, public.owned_items, public.challenge_claims to authenticated;
revoke all on sequence public.credit_ledger_id_seq from anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. MEASURING PROGRESS FROM THE PLAYER'S SYNCED RECORDS
-- Every value is clamped per record so one absurd entry cannot complete a
-- challenge: a study session counts up to 16 h, a run up to 60 km, a
-- football session up to 150 min.
-- ---------------------------------------------------------------------
-- 5.7: safe readers. A value that cannot be read (an impossible date such
-- as 2026-02-30, a flag saved as "yes", text where a number should be)
-- counts as missing instead of raising an error.
create or replace function public.apex_num(t text)
returns numeric language plpgsql immutable set search_path = '' as $$
begin
  if t is null or t !~ '^\s*-?\d+(\.\d+)?\s*$' then return null; end if;
  return t::numeric;
exception when others then return null;
end $$;

create or replace function public.apex_flag(t text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(lower(btrim(t)) in ('true', 't', '1', 'yes', 'y', 'on'), false)
$$;

-- Replaces the 5.6 version: an impossible calendar date is now "no date"
-- instead of an error.
create or replace function public.apex_record_date(d jsonb)
returns date language plpgsql immutable set search_path = '' as $$
declare s text := d->>'date';
begin
  if s is null or s !~ '^\d{4}-\d{2}-\d{2}$' then return null; end if;
  return s::date;
exception when others then return null;
end $$;

create or replace function public.apex_day(t text)
returns date language plpgsql immutable set search_path = '' as $$
begin
  if t is null or t !~ '^\d{4}-\d{2}-\d{2}' then return null; end if;
  return left(t, 10)::date;
exception when others then return null;
end $$;

-- Per-record caps: a study session counts up to 16 h, a run up to 60 km, a
-- football session up to 150 min. Tests are counted once per subject, name
-- and date, so the same paper saved twice is one test. A task counts on the
-- day it was ticked off (doneDay, recorded from 5.7 on).
create or replace function public.apex_metric(p_user uuid, p_metric text, p_from date, p_to date)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare v numeric := 0;
begin
  with r as (
    select collection, data, public.apex_record_date(data) as day
      from public.sync_records
     where user_id = p_user and not deleted and data is not null and jsonb_typeof(data) = 'object'
       and collection in ('study', 'fitness', 'habitLogs', 'testScores', 'tasks')
  ), s as (   -- study, tests excluded (they are not study time)
    select day, lower(coalesce(data->>'type', '')) as type, coalesce(data->>'subject', '') as subject,
           least(greatest(coalesce(public.apex_num(data->>'minutes'), 0), 0), 960) as minutes
      from r where collection = 'study' and day between p_from and p_to
       and lower(coalesce(data->>'type', '')) <> 'test'
  ), f as (
    select day, coalesce(data->>'kind', '') as kind, data
      from r where collection = 'fitness' and day between p_from and p_to
  ), h as (
    select day from r where collection = 'habitLogs' and day between p_from and p_to
       and public.apex_flag(data->>'completed')
  ), t as (
    select distinct lower(btrim(coalesce(data->>'subject', ''))) as subject,
                    lower(btrim(coalesce(data->>'name', ''))) as name, day
      from r where collection = 'testScores' and day between p_from and p_to
       and public.apex_num(data->>'marks') is not null and coalesce(public.apex_num(data->>'max'), 0) > 0
  ), k as (
    select public.apex_day(data->>'doneDay') as day
      from r where collection = 'tasks' and public.apex_flag(data->>'completed')
  )
  select case p_metric
    when 'study_minutes'     then (select coalesce(sum(minutes), 0) from s)
    when 'study_days'        then (select count(distinct day) from s where minutes > 0)
    when 'study_subjects'    then (select count(distinct subject) from s where minutes > 0 and subject <> '')
    when 'paper_sessions'    then (select count(*) from s where type = 'paper solving')
    when 'revision_sessions' then (select count(*) from s where type = 'revision')
    when 'workouts'          then (select count(*) from f where kind in ('strength', 'endurance', 'football', 'other'))
    when 'active_days'       then (select count(distinct day) from f where kind in ('strength', 'endurance', 'football', 'other'))
    when 'training_days'     then (select count(distinct day) from f where kind in ('strength', 'endurance', 'football', 'other', 'rest'))
    when 'rest_days'         then (select count(distinct day) from f where kind = 'rest')
    when 'strength_sessions' then (select count(*) from f where kind = 'strength')
    when 'run_km'            then (select coalesce(sum(least(greatest(coalesce(public.apex_num(data->>'distance'), 0), 0), 60)), 0)
                                     from f where kind = 'endurance' and data->>'activity' = 'Running')
    when 'football_minutes'  then (select coalesce(sum(least(greatest(coalesce(public.apex_num(data->>'minutes'), 0), 0), 150)), 0)
                                     from f where kind = 'football')
    when 'habit_checkins'    then (select count(*) from h)
    when 'habit_days'        then (select count(distinct day) from h)
    when 'tests_logged'      then (select count(*) from t)
    when 'test_subjects'     then (select count(distinct subject) from t where subject <> '')
    when 'tasks_done'        then (select count(*) from k where day between p_from and p_to)
    when 'task_days'         then (select count(distinct day) from k where day between p_from and p_to)
    else null end
  into v;
  if v is null then raise exception 'unknown metric %', p_metric using errcode = '22023'; end if;
  return v;
end $$;

-- The player's level, from their synced EXP (the same formula as xp.js:
-- level n needs 100 + 50·(n−1) EXP).
create or replace function public.apex_player_level(p_user uuid)
returns int language plpgsql stable security definer set search_path = '' as $$
declare total numeric; lvl int := 1; floor_ numeric := 0;
begin
  select public.apex_num(data->>'totalXP') into total from public.sync_records
   where user_id = p_user and collection = 'doc' and record_id = 'apexXPState' and not deleted;
  total := least(greatest(coalesce(total, 0), 0), 100000000);
  while lvl < 999 and total >= floor_ + 100 + 50 * (lvl - 1) loop
    floor_ := floor_ + 100 + 50 * (lvl - 1); lvl := lvl + 1;
  end loop;
  return lvl;
end $$;

-- ---------------------------------------------------------------------
-- 3. PERIODS AND ROTATION
-- "Today" is the player's local date (their timezone, validated). Daily
-- challenges rotate each day and weekly ones each ISO week (Monday start);
-- every player gets the same rotation, one challenge per area.
-- ---------------------------------------------------------------------
create or replace function public.apex_today(p_tz text)
returns date language plpgsql stable set search_path = '' as $$
declare tz text := 'UTC';
begin
  if p_tz is not null and exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz) then tz := p_tz; end if;
  return (now() at time zone tz)::date;
end $$;

create or replace function public.apex_rotation(p_cadence text, p_period text)
returns setof text language sql stable set search_path = '' as $$
  select id from (
    select id, domain, row_number() over (partition by domain order by sort, id) - 1 as i,
           count(*) over (partition by domain) as n
      from public.challenge_defs where cadence = p_cadence and active
  ) d
  where i = mod(('x' || substr(md5(p_period || ':' || domain), 1, 8))::bit(32)::bigint, n)
$$;

-- ---------------------------------------------------------------------
-- 4. CREDITING (internal only — no player can call this)
-- ---------------------------------------------------------------------
create or replace function public.apex_credit(p_user uuid, p_amount int, p_kind text, p_ref text, p_note text)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare bal int;
begin
  insert into public.wallets (user_id) values (p_user) on conflict (user_id) do nothing;
  select balance into bal from public.wallets where user_id = p_user for update;
  if bal + p_amount < 0 then raise exception 'insufficient credits' using errcode = 'P0001'; end if;
  bal := bal + p_amount;
  update public.wallets set balance = bal, updated_at = now() where user_id = p_user;
  insert into public.credit_ledger (user_id, amount, balance_after, kind, ref, note)
  values (p_user, p_amount, bal, p_kind, p_ref, p_note);
  return bal;
end $$;

-- Rewards unlocked by level. Called from my_progression.
create or replace function public.apex_apply_level_unlocks(p_user uuid)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare lvl int := public.apex_player_level(p_user); n int;
begin
  insert into public.owned_items (user_id, item_id, how)
  select p_user, id, 'level' from public.store_items
   where active and unlock_level is not null and unlock_level <= lvl
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- 5. WHAT THE APP CALLS
-- ---------------------------------------------------------------------
-- 5.7: each challenge is measured on its own; if one cannot be measured it
-- shows no progress (and cannot be claimed) instead of failing the page.
create or replace function public.apex_challenge_view(p_user uuid, d public.challenge_defs, p_today date, p_period text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v numeric; failed boolean := false;
        claimed boolean := exists (select 1 from public.challenge_claims where user_id = p_user and challenge_id = d.id and period = p_period);
begin
  begin
    v := public.apex_metric(p_user, d.metric, p_from, p_to);
  exception when others then v := 0; failed := true;
  end;
  return jsonb_build_object('id', d.id, 'cadence', d.cadence, 'domain', d.domain, 'title', d.title, 'description', d.description,
    'difficulty', d.difficulty, 'reward', d.reward, 'target', d.target, 'metric', d.metric, 'value', least(v, d.target * 10), 'period', p_period,
    'unlocks', d.unlocks, 'claimed', claimed, 'claimable', not claimed and not failed and v >= d.target, 'unmeasured', failed);
end $$;

create or replace function public.my_progression(p_tz text default 'UTC')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  me     uuid := auth.uid();
  today  date;
  wk_from date; wk_to date; day_key text; wk_key text;
  w      public.wallets;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  today := public.apex_today(p_tz);
  wk_from := date_trunc('week', today)::date; wk_to := wk_from + 6;
  day_key := to_char(today, 'YYYY-MM-DD'); wk_key := to_char(today, 'IYYY-"W"IW');
  perform public.apex_apply_level_unlocks(me);
  insert into public.wallets (user_id) values (me) on conflict (user_id) do nothing;
  select * into w from public.wallets where user_id = me;
  return jsonb_build_object(
    'balance', w.balance,
    'grant_claimed', w.grant_claimed_at is not null,
    'level', public.apex_player_level(me),
    'today', day_key, 'week', wk_key, 'week_ends', wk_to,
    'daily', coalesce((select jsonb_agg(public.apex_challenge_view(me, d, today, day_key, today, today) order by d.domain)
                         from public.challenge_defs d where d.id in (select public.apex_rotation('daily', day_key))), '[]'),
    'weekly', coalesce((select jsonb_agg(public.apex_challenge_view(me, d, today, wk_key, wk_from, wk_to) order by d.domain)
                          from public.challenge_defs d where d.id in (select public.apex_rotation('weekly', wk_key))), '[]'),
    'milestones', coalesce((select jsonb_agg(public.apex_challenge_view(me, d, today, 'all', date '1900-01-01', today) order by d.domain, d.sort)
                              from public.challenge_defs d where d.cadence = 'milestone' and d.active), '[]'),
    'owned', coalesce((select jsonb_agg(jsonb_build_object('id', item_id, 'how', how, 'at', acquired_at) order by acquired_at)
                         from public.owned_items where user_id = me), '[]'),
    'ledger', coalesce((select jsonb_agg(x order by x->>'at' desc) from (
                          select jsonb_build_object('amount', amount, 'balance', balance_after, 'kind', kind, 'ref', ref, 'note', note, 'at', created_at) x
                            from public.credit_ledger where user_id = me order by created_at desc limit 100) t), '[]')
  );
end $$;

create or replace function public.claim_challenge(p_id text, p_tz text default 'UTC')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid(); d public.challenge_defs; today date; period text; f date; t date; v numeric; bal int;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into d from public.challenge_defs where id = p_id and active;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  today := public.apex_today(p_tz);
  if d.cadence = 'daily' then period := to_char(today, 'YYYY-MM-DD'); f := today; t := today;
  elsif d.cadence = 'weekly' then period := to_char(today, 'IYYY-"W"IW'); f := date_trunc('week', today)::date; t := f + 6;
  else period := 'all'; f := date '1900-01-01'; t := today; end if;
  if d.cadence <> 'milestone' and p_id not in (select public.apex_rotation(d.cadence, period)) then
    return jsonb_build_object('ok', false, 'reason', 'not_active');
  end if;
  v := public.apex_metric(me, d.metric, f, t);
  if v < d.target then return jsonb_build_object('ok', false, 'reason', 'not_done', 'value', v, 'target', d.target); end if;
  begin
    insert into public.challenge_claims (user_id, challenge_id, period, value, reward) values (me, d.id, period, v, d.reward);
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'already_claimed');
  end;
  bal := public.apex_credit(me, d.reward, case when d.cadence = 'milestone' then 'milestone' else 'challenge' end,
                            d.id || ':' || period, d.title);
  if d.unlocks is not null then
    insert into public.owned_items (user_id, item_id, how) values (me, d.unlocks, 'milestone') on conflict do nothing;
  end if;
  return jsonb_build_object('ok', true, 'reward', d.reward, 'balance', bal, 'unlocked', d.unlocks);
end $$;

-- One-time starting grant for existing players, from their synced history:
-- 2 per study hour (max 300), 3 per workout (max 200), 15 per level above 1
-- (max 200). Total at most 600. Paid once, ever.
create or replace function public.claim_starting_grant(p_tz text default 'UTC')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); w public.wallets; today date; hours numeric; workouts numeric; lvl int; amount int; bal int;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  insert into public.wallets (user_id) values (me) on conflict (user_id) do nothing;
  select * into w from public.wallets where user_id = me for update;
  if w.grant_claimed_at is not null then return jsonb_build_object('ok', false, 'reason', 'already_claimed', 'balance', w.balance); end if;
  today := public.apex_today(p_tz);
  hours    := public.apex_metric(me, 'study_minutes', date '1900-01-01', today) / 60;
  workouts := public.apex_metric(me, 'workouts', date '1900-01-01', today);
  lvl      := public.apex_player_level(me);
  amount   := least(600, least(300, floor(hours * 2)::int) + least(200, (workouts * 3)::int) + least(200, (lvl - 1) * 15));
  update public.wallets set grant_claimed_at = now() where user_id = me;
  bal := w.balance;
  if amount > 0 then bal := public.apex_credit(me, amount, 'grant', 'starting', 'Starting credits from your APEX history'); end if;
  return jsonb_build_object('ok', true, 'amount', amount, 'balance', bal,
                            'from', jsonb_build_object('study_hours', round(hours, 1), 'workouts', workouts, 'level', lvl));
end $$;

create or replace function public.purchase_item(p_item text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); it public.store_items; bal int;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into it from public.store_items where id = p_item and active;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  if not it.purchasable then return jsonb_build_object('ok', false, 'reason', 'not_for_sale'); end if;
  insert into public.wallets (user_id) values (me) on conflict (user_id) do nothing;
  select balance into bal from public.wallets where user_id = me for update;     -- serialises purchases
  if exists (select 1 from public.owned_items where user_id = me and item_id = it.id) then
    return jsonb_build_object('ok', false, 'reason', 'owned', 'balance', bal);
  end if;
  if bal < it.price then return jsonb_build_object('ok', false, 'reason', 'insufficient', 'balance', bal, 'price', it.price); end if;
  insert into public.owned_items (user_id, item_id, how) values (me, it.id, 'purchase');
  if it.price > 0 then bal := public.apex_credit(me, -it.price, 'purchase', it.id, it.name); end if;
  return jsonb_build_object('ok', true, 'balance', bal, 'item', it.id);
end $$;

-- ---------------------------------------------------------------------
-- 6. PERMISSIONS
-- ---------------------------------------------------------------------
revoke execute on function public.apex_num(text) from public, anon, authenticated;
revoke execute on function public.apex_flag(text) from public, anon, authenticated;
revoke execute on function public.apex_day(text) from public, anon, authenticated;
revoke execute on function public.apex_record_date(jsonb) from public, anon, authenticated;
revoke execute on function public.apex_metric(uuid, text, date, date) from public, anon, authenticated;
revoke execute on function public.apex_player_level(uuid) from public, anon, authenticated;
revoke execute on function public.apex_credit(uuid, int, text, text, text) from public, anon, authenticated;
revoke execute on function public.apex_apply_level_unlocks(uuid) from public, anon, authenticated;
revoke execute on function public.apex_challenge_view(uuid, public.challenge_defs, date, text, date, date) from public, anon, authenticated;
revoke execute on function public.my_progression(text) from public;
revoke execute on function public.claim_challenge(text, text) from public;
revoke execute on function public.claim_starting_grant(text) from public;
revoke execute on function public.purchase_item(text) from public;
grant execute on function public.my_progression(text) to authenticated;
grant execute on function public.claim_challenge(text, text) to authenticated;
grant execute on function public.claim_starting_grant(text) to authenticated;
grant execute on function public.purchase_item(text) to authenticated;

-- ---------------------------------------------------------------------
-- 7. CATALOGUE AND CHALLENGES (edit here, then re-run this file)
-- Pace: a player who studies and trains most days earns roughly 150–250
-- credits a week, so a theme takes about a week and an analytics module
-- about two to three weeks.
-- ---------------------------------------------------------------------
insert into public.store_items (id, kind, name, description, price, purchasable, unlock_level, unlock_milestone, sort) values
  ('theme-ocean',        'theme', 'Ocean',         'Deep navy with bright cyan accents.',                         150, true,  null, null, 10),
  ('theme-sakura',       'theme', 'Sakura',        'Soft blossom pink on a dark plum base.',                      180, true,  null, null, 11),
  ('theme-solar',        'theme', 'Solar',         'Warm amber and orange, like late afternoon.',                 200, true,  null, null, 12),
  ('theme-aurora',       'theme', 'Aurora',        'Teal fading into violet, northern-lights style.',             220, true,  null, null, 13),
  ('theme-arctic',       'theme', 'Arctic',        'Icy blues and frost white. Unlocks at level 5.',                0, false, 5,    null, 14),
  ('theme-midnight-gold','theme', 'Midnight Gold', 'Black and gold. Unlocks at level 10.',                          0, false, 10,   null, 15),
  ('theme-obsidian',     'theme', 'Obsidian',      'Pure black with a violet edge. Earned by studying 100 hours.',  0, false, null, 'm-study-100h', 16),
  ('style-rounded',      'style', 'Soft corners',  'Rounder cards and buttons throughout APEX.',                  120, true,  null, null, 20),
  ('style-compact',      'style', 'Compact',       'Tighter spacing so more fits on screen.',                     120, true,  null, null, 21),
  ('style-glass',        'style', 'Frosted glass', 'Translucent cards with a soft blur.',                         250, true,  null, null, 22),
  ('icon-ember',         'icon',  'Ember icon',    'A red-orange APEX icon.',                                     100, true,  null, null, 30),
  ('icon-glacier',       'icon',  'Glacier icon',  'An icy blue APEX icon.',                                      100, true,  null, null, 31),
  ('icon-mono',          'icon',  'Mono icon',     'A black-and-white APEX icon.',                                150, true,  null, null, 32),
  ('icon-gold',          'icon',  'Gold icon',     'A gold APEX icon. Unlocks at level 15.',                        0, false, 15,   null, 33),
  ('analytics-training-load', 'analytics', 'Training load & consistency', 'Weekly training days, streaks, rest balance and a load-change warning built from your workouts. Also earned by training on 30 different days.', 450, true, null, 'm-fit-days-30', 40),
  ('analytics-strength', 'analytics', 'Strength progress', 'Per-exercise volume and best-set trends and your personal records. Also earned with 50 strength sessions.', 400, true, null, 'm-strength-50', 41),
  ('analytics-endurance','analytics', 'Endurance insights', 'Weekly distance, pace trend and best efforts for runs and rides. Also earned by running 100 km.', 400, true, null, 'm-run-100', 42),
  ('analytics-football', 'analytics', 'Football insights', 'Minutes and ratings by position over time, and match versus training. Also earned with 1,000 football minutes.', 400, true, null, 'm-football-1000', 43),
  ('analytics-study',    'analytics', 'Study insights', 'Study-type mix per subject, best days of the week and a consistency score. Also earned by studying 50 hours.', 450, true, null, 'm-study-50h', 44)
on conflict (id) do update set kind = excluded.kind, name = excluded.name, description = excluded.description,
  price = excluded.price, purchasable = excluded.purchasable, unlock_level = excluded.unlock_level,
  unlock_milestone = excluded.unlock_milestone, sort = excluded.sort, active = true;

insert into public.challenge_defs (id, cadence, domain, title, description, metric, target, difficulty, reward, unlocks, sort) values
  -- daily: one study, one fitness, one habits challenge each day
  ('d-study-60',      'daily', 'study',   'Hour of focus',        'Study for 60 minutes today.',                         'study_minutes', 60,  'easy',   5, null, 1),
  ('d-study-120',     'daily', 'study',   'Two-hour block',       'Study for 2 hours today.',                            'study_minutes', 120, 'medium', 10, null, 2),
  ('d-study-180',     'daily', 'study',   'Deep work',            'Study for 3 hours today.',                            'study_minutes', 180, 'hard',   15, null, 3),
  ('d-paper-1',       'daily', 'study',   'Paper day',            'Log a Paper Solving session today.',                  'paper_sessions', 1, 'medium', 10, null, 4),
  ('d-revision-1',    'daily', 'study',   'Look back',            'Log a Revision session today.',                       'revision_sessions', 1, 'easy', 5, null, 5),
  ('d-subjects-2',    'daily', 'study',   'Mix it up',            'Study two different subjects today.',                 'study_subjects', 2, 'medium', 10, null, 6),
  ('d-fit-1',         'daily', 'fitness', 'Move today',           'Log any workout today.',                              'workouts', 1, 'easy', 5, null, 1),
  ('d-fit-log',       'daily', 'fitness', 'Train or recover',     'Log a workout or a planned rest day today.',          'training_days', 1, 'easy', 5, null, 2),
  ('d-run-3',         'daily', 'fitness', 'Three kilometres',     'Run at least 3 km today.',                            'run_km', 3, 'medium', 10, null, 3),
  ('d-football-45',   'daily', 'fitness', 'On the pitch',         'Play 45 minutes of football today.',                  'football_minutes', 45, 'medium', 10, null, 4),
  ('d-habit-1',       'daily', 'habits',  'Keep the chain',       'Complete one habit today.',                           'habit_checkins', 1, 'easy', 5, null, 1),
  ('d-habit-3',       'daily', 'habits',  'Full routine',         'Complete three habit check-ins today.',               'habit_checkins', 3, 'medium', 10, null, 2),
  -- weekly: one per area each week; consistency over volume
  ('w-study-10h',     'weekly', 'study',   'Ten-hour week',       'Study 10 hours this week.',                           'study_minutes', 600, 'medium', 40, null, 1),
  ('w-study-days-5',  'weekly', 'study',   'Five-day streak',     'Study on 5 different days this week.',                'study_days', 5, 'medium', 40, null, 2),
  ('w-study-20h',     'weekly', 'study',   'Twenty-hour week',    'Study 20 hours this week.',                           'study_minutes', 1200, 'hard', 60, null, 3),
  ('w-paper-3',       'weekly', 'study',   'Exam conditions',     'Log 3 Paper Solving sessions this week.',             'paper_sessions', 3, 'hard', 60, null, 4),
  ('w-revision-3',    'weekly', 'study',   'Revision rhythm',     'Log 3 Revision sessions this week.',                  'revision_sessions', 3, 'medium', 40, null, 5),
  ('w-fit-days-3',    'weekly', 'fitness', 'Three training days', 'Train on 3 different days this week.',                'active_days', 3, 'medium', 40, null, 1),
  ('w-fit-days-4',    'weekly', 'fitness', 'Four training days',  'Train on 4 different days this week, with rest in between.', 'active_days', 4, 'hard', 60, null, 2),
  ('w-rest-1',        'weekly', 'fitness', 'Recovery counts',     'Log at least one planned rest day this week.',        'rest_days', 1, 'easy', 20, null, 3),
  ('w-run-12',        'weekly', 'fitness', 'Twelve kilometres',   'Run 12 km in total this week.',                       'run_km', 12, 'hard', 60, null, 4),
  ('w-habit-days-5',  'weekly', 'habits',  'Steady habits',       'Complete habits on 5 different days this week.',      'habit_days', 5, 'medium', 40, null, 1),
  -- milestones: lifetime, claimed once
  ('m-study-10h',     'milestone', 'study',   'First ten hours',      'Study 10 hours in total.',                 'study_minutes', 600,   'easy',   30,  null, 1),
  ('m-study-50h',     'milestone', 'study',   'Fifty hours',          'Study 50 hours in total.',                 'study_minutes', 3000,  'hard',   100, 'analytics-study', 2),
  ('m-study-100h',    'milestone', 'study',   'Century',              'Study 100 hours in total.',                'study_minutes', 6000,  'elite',  200, 'theme-obsidian', 3),
  ('m-study-250h',    'milestone', 'study',   'Two hundred fifty',    'Study 250 hours in total.',                'study_minutes', 15000, 'elite',  300, null, 4),
  ('m-study-days-30', 'milestone', 'study',   'Thirty study days',    'Study on 30 different days.',              'study_days', 30,      'medium', 80,  null, 5),
  ('m-paper-10',      'milestone', 'study',   'Ten papers',           'Log 10 Paper Solving sessions.',           'paper_sessions', 10,  'medium', 60,  null, 6),
  ('m-paper-50',      'milestone', 'study',   'Fifty papers',         'Log 50 Paper Solving sessions.',           'paper_sessions', 50,  'hard',   150, null, 7),
  ('m-fit-days-10',   'milestone', 'fitness', 'Ten training days',    'Train on 10 different days.',              'active_days', 10,     'medium', 50,  null, 1),
  ('m-fit-days-30',   'milestone', 'fitness', 'Thirty training days', 'Train on 30 different days.',              'active_days', 30,     'hard',   120, 'analytics-training-load', 2),
  ('m-strength-50',   'milestone', 'fitness', 'Fifty sessions',       'Log 50 strength sessions.',                'strength_sessions', 50, 'hard', 120, 'analytics-strength', 3),
  ('m-run-100',       'milestone', 'fitness', 'Hundred kilometres',   'Run 100 km in total.',                     'run_km', 100,          'hard',   120, 'analytics-endurance', 4),
  ('m-football-1000', 'milestone', 'fitness', 'A thousand minutes',   'Play 1,000 minutes of football.',          'football_minutes', 1000, 'hard', 120, 'analytics-football', 5),
  ('m-rest-10',       'milestone', 'fitness', 'Smart recovery',       'Log 10 planned rest days.',                'rest_days', 10,        'easy',   40,  null, 6),
  ('m-habit-100',     'milestone', 'habits',  'Hundred check-ins',    'Complete 100 habit check-ins.',            'habit_checkins', 100,  'medium', 80,  null, 1),
  -- 5.7: tests and tasks. Tests are weekly (not a daily activity).
  ('d-tasks-3',      'daily',     'tasks', 'Clear three',          'Tick off 3 tasks today.',                         'tasks_done', 3,  'easy',   5,  null, 1),
  ('d-tasks-5',      'daily',     'tasks', 'Productive day',       'Tick off 5 tasks today.',                         'tasks_done', 5,  'medium', 10, null, 2),
  -- weekly: one tests and one tasks challenge each week
  ('w-tests-1',      'weekly',    'tests', 'Test yourself',        'Record at least one test this week.',             'tests_logged', 1, 'easy',  20, null, 1),
  ('w-tests-2',      'weekly',    'tests', 'Two papers',           'Record 2 tests this week.',                       'tests_logged', 2, 'medium', 35, null, 2),
  ('w-tests-subj-2', 'weekly',    'tests', 'Spread the checks',    'Record tests in 2 different subjects this week.', 'test_subjects', 2, 'medium', 35, null, 3),
  ('w-tasks-15',     'weekly',    'tasks', 'Fifteen done',         'Tick off 15 tasks this week.',                    'tasks_done', 15, 'medium', 30, null, 1),
  ('w-task-days-5',  'weekly',    'tasks', 'Five busy days',       'Tick off tasks on 5 different days this week.',   'task_days', 5,   'medium', 30, null, 2),
  -- milestones
  ('m-tests-10',     'milestone', 'tests', 'Ten tests',            'Record 10 tests.',                                'tests_logged', 10, 'medium', 60,  null, 1),
  ('m-tests-50',     'milestone', 'tests', 'Fifty tests',          'Record 50 tests.',                                'tests_logged', 50, 'hard',   150, null, 2),
  ('m-tasks-100',    'milestone', 'tasks', 'Hundred tasks',        'Tick off 100 tasks.',                             'tasks_done', 100,  'medium', 60,  null, 1)
on conflict (id) do update set cadence = excluded.cadence, domain = excluded.domain, title = excluded.title,
  description = excluded.description, metric = excluded.metric, target = excluded.target, difficulty = excluded.difficulty,
  reward = excluded.reward, unlocks = excluded.unlocks, sort = excluded.sort, active = true;

-- Make the API notice replaced functions straight away.
notify pgrst, 'reload schema';
