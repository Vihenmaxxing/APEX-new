-- =====================================================================
-- APEX 5.8 — challenge library, bigger Apex Store, new sync areas
--
-- Run AFTER apex-schema.sql and apex-progression.sql. If your project
-- already runs 5.7, run ONLY this file (SQL Editor → New query → paste →
-- Run). Safe to run again: nothing is dropped, and no wallet, balance,
-- ledger row, claim, purchase or synced record is changed or removed.
--
-- What it does
--   1. Lets the app sync two new areas: monthly targets (mtargets) and
--      long-term goals (goals). Each player still reads and writes only
--      their own rows (the 5.6 sync functions and row level security).
--   2. Challenges get a duration (short / medium / long) and five tiers
--      (easy, moderate, hard, extreme, legendary). Monthly challenges are
--      new. The old tiers are renamed: medium → moderate, elite → extreme.
--   3. A much larger challenge library (section 6). Task challenges are
--      switched off, because Task Control is removed in 5.8; past claims of
--      them stay in your history.
--   4. New measurements the server can check from your synced records:
--      focused and deep sessions, chapters, study and habit streaks, best
--      subject, test scores, completed targets and goals, and your level.
--   5. The Apex Store gets new kinds (accent colours, clock faces, heading
--      fonts, badges and frames) and new items; prices rise by about 20%.
--      Items you already own stay owned.
--
-- The rules that keep credits honest are unchanged: only the server adds
-- credits, after measuring your synced records; every challenge can be
-- claimed once per day / week / month / lifetime (a unique key in
-- challenge_claims), so two devices or a double click can never pay twice;
-- purchases lock the wallet row and can never take the balance below zero.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. NEW SYNC AREAS
-- ---------------------------------------------------------------------
create or replace function public.apex_sync_collection_ok(c text)
returns boolean language sql immutable set search_path = '' as $$
  select c = any (array['doc','study','tasks','habits','habitLogs','fitness','xpLedger',
                        'testScores','financeTx','specialDays','quotes',
                        -- 5.7: daily targets, their check-offs, monthly study targets
                        'targets','targetLog','monthTargets',
                        -- 5.8: custom monthly targets and long-term goals
                        'mtargets','goals'])
$$;

-- ---------------------------------------------------------------------
-- 2. CHALLENGE DURATIONS AND TIERS
-- ---------------------------------------------------------------------
alter table public.challenge_defs add column if not exists duration text;

do $$
begin
  -- cadence: daily, weekly, monthly (new), milestone
  if exists (select 1 from pg_constraint where conname = 'challenge_defs_cadence_check' and conrelid = 'public.challenge_defs'::regclass) then
    alter table public.challenge_defs drop constraint challenge_defs_cadence_check;
  end if;
  alter table public.challenge_defs add constraint challenge_defs_cadence_check
    check (cadence in ('daily', 'weekly', 'monthly', 'milestone'));

  -- tiers: rename the old ones first, then check the new five
  if exists (select 1 from pg_constraint where conname = 'challenge_defs_difficulty_check' and conrelid = 'public.challenge_defs'::regclass) then
    alter table public.challenge_defs drop constraint challenge_defs_difficulty_check;
  end if;
  update public.challenge_defs set difficulty = 'moderate' where difficulty = 'medium';
  update public.challenge_defs set difficulty = 'extreme'  where difficulty = 'elite';
  alter table public.challenge_defs add constraint challenge_defs_difficulty_check
    check (difficulty in ('easy', 'moderate', 'hard', 'extreme', 'legendary'));

  -- areas: tasks stays allowed so old rows remain valid
  if exists (select 1 from pg_constraint where conname = 'challenge_defs_domain_check' and conrelid = 'public.challenge_defs'::regclass) then
    alter table public.challenge_defs drop constraint challenge_defs_domain_check;
  end if;
  alter table public.challenge_defs add constraint challenge_defs_domain_check
    check (domain in ('study', 'fitness', 'habits', 'tests', 'tasks', 'planning', 'progress'));

  update public.challenge_defs set duration = case cadence when 'daily' then 'short' when 'weekly' then 'medium' else 'long' end
   where duration is null;
  if exists (select 1 from pg_constraint where conname = 'challenge_defs_duration_check' and conrelid = 'public.challenge_defs'::regclass) then
    alter table public.challenge_defs drop constraint challenge_defs_duration_check;
  end if;
  alter table public.challenge_defs add constraint challenge_defs_duration_check
    check (duration in ('short', 'medium', 'long'));

  -- store kinds
  if exists (select 1 from pg_constraint where conname = 'store_items_kind_check' and conrelid = 'public.store_items'::regclass) then
    alter table public.store_items drop constraint store_items_kind_check;
  end if;
  alter table public.store_items add constraint store_items_kind_check
    check (kind in ('theme', 'style', 'icon', 'analytics', 'accent', 'clock', 'font', 'badge', 'frame'));
end $$;

-- ---------------------------------------------------------------------
-- 3. MEASURING PROGRESS (replaces the 5.7 version; every 5.7 metric is
--    kept and measured exactly as before)
-- Caps per record are unchanged: a study session counts up to 16 h, a run
-- up to 60 km, football up to 150 min. A focused session is 45 minutes or
-- more, a deep session 90 minutes or more. A test is counted once per
-- subject, name and date; "good" means 70% or more, "great" 90% or more.
-- A target or goal counts as completed only if it was completed on a later
-- day than it was created, so setting one up and ticking it off at once
-- never pays.
-- ---------------------------------------------------------------------
create or replace function public.apex_longest_run(days date[])
returns int language plpgsql immutable set search_path = '' as $$
declare best int := 0; run int := 0; prev date := null; d date;
begin
  for d in select distinct x from unnest(days) x where x is not null order by 1 loop
    if prev is not null and d = prev + 1 then run := run + 1; else run := 1; end if;
    if run > best then best := run; end if;
    prev := d;
  end loop;
  return best;
end $$;

create or replace function public.apex_metric(p_user uuid, p_metric text, p_from date, p_to date)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare v numeric := 0;
begin
  if p_metric = 'player_level' then return public.apex_player_level(p_user); end if;
  with r as (
    select collection, data, public.apex_record_date(data) as day
      from public.sync_records
     where user_id = p_user and not deleted and data is not null and jsonb_typeof(data) = 'object'
       and collection in ('study', 'fitness', 'habitLogs', 'testScores', 'tasks', 'mtargets', 'goals')
  ), s as (   -- study, tests excluded (they are not study time)
    select day, lower(coalesce(data->>'type', '')) as type, coalesce(data->>'subject', '') as subject,
           lower(btrim(coalesce(data->>'chapter', ''))) as chapter, public.apex_flag(data->>'chapterDone') as chapter_done,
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
    select lower(btrim(coalesce(data->>'subject', ''))) as subject, lower(btrim(coalesce(data->>'name', ''))) as name, day,
           max(public.apex_num(data->>'marks') / nullif(public.apex_num(data->>'max'), 0)) as ratio
      from r where collection = 'testScores' and day between p_from and p_to
       and public.apex_num(data->>'marks') is not null and coalesce(public.apex_num(data->>'max'), 0) > 0
     group by 1, 2, 3
  ), k as (
    select public.apex_day(data->>'doneDay') as day
      from r where collection = 'tasks' and public.apex_flag(data->>'completed')
  ), done_items as (   -- completed targets and goals, completed on a later day than created
    select collection, public.apex_day(data->>'completedAt') as day
      from r where collection in ('mtargets', 'goals')
       and lower(coalesce(data->>'status', '')) = 'completed'
       and public.apex_day(data->>'completedAt') > public.apex_day(data->>'createdAt')
  )
  select case p_metric
    when 'study_minutes'     then (select coalesce(sum(minutes), 0) from s)
    when 'study_days'        then (select count(distinct day) from s where minutes > 0)
    when 'study_subjects'    then (select count(distinct subject) from s where minutes > 0 and subject <> '')
    when 'paper_sessions'    then (select count(*) from s where type = 'paper solving')
    when 'revision_sessions' then (select count(*) from s where type = 'revision')
    when 'learning_sessions' then (select count(*) from s where type = 'learning')
    when 'focus_sessions'    then (select count(*) from s where minutes >= 45)
    when 'deep_sessions'     then (select count(*) from s where minutes >= 90)
    when 'chapters_done'     then (select count(distinct (lower(subject), chapter)) from s where chapter_done and chapter <> '')
    when 'study_streak'      then (select public.apex_longest_run(array_agg(day)) from s where minutes > 0)
    when 'subject_best_minutes' then (select coalesce(max(m), 0) from (select sum(minutes) m from s where subject <> '' group by lower(subject)) x)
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
    when 'habit_streak'      then (select public.apex_longest_run(array_agg(day)) from h)
    when 'tests_logged'      then (select count(*) from t)
    when 'test_subjects'     then (select count(distinct subject) from t where subject <> '')
    when 'tests_good'        then (select count(*) from t where ratio >= 0.7)
    when 'tests_great'       then (select count(*) from t where ratio >= 0.9)
    when 'targets_done'      then (select count(*) from done_items where collection = 'mtargets' and day between p_from and p_to)
    when 'goals_done'        then (select count(*) from done_items where collection = 'goals' and day between p_from and p_to)
    when 'tasks_done'        then (select count(*) from k where day between p_from and p_to)
    when 'task_days'         then (select count(distinct day) from k where day between p_from and p_to)
    else null end
  into v;
  if v is null then raise exception 'unknown metric %', p_metric using errcode = '22023'; end if;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- 4. ROTATION (replaces the 5.6 version)
-- Short (daily) and medium (weekly) challenges rotate: each day or week
-- every player gets one challenge per area AND tier, chosen the same way
-- for everyone. Monthly challenges and milestones are all shown.
-- ---------------------------------------------------------------------
create or replace function public.apex_rotation(p_cadence text, p_period text)
returns setof text language sql stable set search_path = '' as $$
  select id from (
    select id, domain, difficulty,
           row_number() over (partition by domain, difficulty order by sort, id) - 1 as i,
           count(*) over (partition by domain, difficulty) as n
      from public.challenge_defs where cadence = p_cadence and active
  ) d
  where i = mod(('x' || substr(md5(p_period || ':' || domain || ':' || difficulty), 1, 8))::bit(32)::bigint, n)
$$;

-- ---------------------------------------------------------------------
-- 5. WHAT THE APP CALLS (replace the 5.7 versions)
-- ---------------------------------------------------------------------
create or replace function public.apex_challenge_view(p_user uuid, d public.challenge_defs, p_today date, p_period text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v numeric; failed boolean := false;
        claimed boolean := exists (select 1 from public.challenge_claims where user_id = p_user and challenge_id = d.id and period = p_period);
begin
  begin
    v := public.apex_metric(p_user, d.metric, p_from, p_to);
  exception when others then v := 0; failed := true;
  end;
  return jsonb_build_object('id', d.id, 'cadence', d.cadence, 'duration', coalesce(d.duration, 'long'), 'domain', d.domain,
    'title', d.title, 'description', d.description, 'difficulty', d.difficulty, 'tier', d.difficulty,
    'reward', d.reward, 'target', d.target, 'metric', d.metric, 'value', least(v, d.target * 10), 'period', p_period, 'ends', p_to,
    'unlocks', d.unlocks, 'claimed', claimed, 'claimable', not claimed and not failed and v >= d.target, 'unmeasured', failed);
end $$;

create or replace function public.apex_period(p_cadence text, p_today date, out period text, out f date, out t date)
language plpgsql immutable set search_path = '' as $$
begin
  if p_cadence = 'daily' then period := to_char(p_today, 'YYYY-MM-DD'); f := p_today; t := p_today;
  elsif p_cadence = 'weekly' then period := to_char(p_today, 'IYYY-"W"IW'); f := date_trunc('week', p_today)::date; t := f + 6;
  elsif p_cadence = 'monthly' then period := to_char(p_today, 'YYYY-MM'); f := date_trunc('month', p_today)::date; t := (f + interval '1 month')::date - 1;
  else period := 'all'; f := date '1900-01-01'; t := p_today; end if;
end $$;

create or replace function public.my_progression(p_tz text default 'UTC')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid(); today date;
  pd record; pw record; pm record; pa record;
  w public.wallets;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  today := public.apex_today(p_tz);
  select * into pd from public.apex_period('daily', today);
  select * into pw from public.apex_period('weekly', today);
  select * into pm from public.apex_period('monthly', today);
  select * into pa from public.apex_period('milestone', today);
  perform public.apex_apply_level_unlocks(me);
  insert into public.wallets (user_id) values (me) on conflict (user_id) do nothing;
  select * into w from public.wallets where user_id = me;
  return jsonb_build_object(
    'balance', w.balance,
    'grant_claimed', w.grant_claimed_at is not null,
    'level', public.apex_player_level(me),
    'today', pd.period, 'week', pw.period, 'week_ends', pw.t, 'month', pm.period, 'month_ends', pm.t,
    'daily', coalesce((select jsonb_agg(public.apex_challenge_view(me, d, today, pd.period, pd.f, pd.t) order by d.domain, d.sort)
                         from public.challenge_defs d where d.id in (select public.apex_rotation('daily', pd.period))), '[]'),
    'weekly', coalesce((select jsonb_agg(public.apex_challenge_view(me, d, today, pw.period, pw.f, pw.t) order by d.domain, d.sort)
                          from public.challenge_defs d where d.id in (select public.apex_rotation('weekly', pw.period))), '[]'),
    'monthly', coalesce((select jsonb_agg(public.apex_challenge_view(me, d, today, pm.period, pm.f, pm.t) order by d.domain, d.sort)
                           from public.challenge_defs d where d.cadence = 'monthly' and d.active), '[]'),
    'milestones', coalesce((select jsonb_agg(public.apex_challenge_view(me, d, today, 'all', pa.f, pa.t) order by d.domain, d.sort)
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
  me uuid := auth.uid(); d public.challenge_defs; today date; p record; v numeric; bal int;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into d from public.challenge_defs where id = p_id and active;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  today := public.apex_today(p_tz);
  select * into p from public.apex_period(d.cadence, today);
  if d.cadence in ('daily', 'weekly') and p_id not in (select public.apex_rotation(d.cadence, p.period)) then
    return jsonb_build_object('ok', false, 'reason', 'not_active');
  end if;
  -- Already claimed? Answer straight away (the unique key below is what
  -- actually guarantees a single payment, even for two devices at once).
  if exists (select 1 from public.challenge_claims where user_id = me and challenge_id = d.id and period = p.period) then
    return jsonb_build_object('ok', false, 'reason', 'already_claimed');
  end if;
  v := public.apex_metric(me, d.metric, p.f, p.t);
  if v < d.target then return jsonb_build_object('ok', false, 'reason', 'not_done', 'value', v, 'target', d.target); end if;
  begin
    insert into public.challenge_claims (user_id, challenge_id, period, value, reward) values (me, d.id, p.period, v, d.reward);
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'already_claimed');
  end;
  bal := public.apex_credit(me, d.reward, case when d.cadence = 'milestone' then 'milestone' else 'challenge' end,
                            d.id || ':' || p.period, d.title);
  if d.unlocks is not null then
    insert into public.owned_items (user_id, item_id, how) values (me, d.unlocks, 'milestone') on conflict do nothing;
  end if;
  return jsonb_build_object('ok', true, 'reward', d.reward, 'balance', bal, 'unlocked', d.unlocks);
end $$;

revoke execute on function public.apex_longest_run(date[]) from public, anon, authenticated;
revoke execute on function public.apex_period(text, date) from public, anon, authenticated;
revoke execute on function public.apex_metric(uuid, text, date, date) from public, anon, authenticated;
revoke execute on function public.apex_challenge_view(uuid, public.challenge_defs, date, text, date, date) from public, anon, authenticated;
revoke execute on function public.my_progression(text) from public;
revoke execute on function public.claim_challenge(text, text) from public;
grant execute on function public.my_progression(text) to authenticated;
grant execute on function public.claim_challenge(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 6. THE APEX STORE (edit here, then re-run this file)
-- Pace: a student who studies most days and keeps a few habits earns
-- roughly 1,200–1,800 credits a month from challenges, so a theme takes a
-- few days, a clock face or frame about a week, and the legendary items a
-- month or more. Nothing needs extreme effort to afford.
-- ---------------------------------------------------------------------
insert into public.store_items (id, kind, name, description, price, purchasable, unlock_level, unlock_milestone, sort) values
  -- colour themes
  ('theme-ocean',         'theme', 'Ocean',          'Deep navy with bright cyan accents.',                        180, true,  null, null, 10),
  ('theme-sakura',        'theme', 'Sakura',         'Soft blossom pink on a dark plum base.',                     215, true,  null, null, 11),
  ('theme-solar',         'theme', 'Solar',          'Warm amber and orange, like late afternoon.',                240, true,  null, null, 12),
  ('theme-aurora',        'theme', 'Aurora',         'Teal fading into violet, northern-lights style.',            265, true,  null, null, 13),
  ('theme-forest',        'theme', 'Forest',         'Pine green and moss on a deep woodland base.',               240, true,  null, null, 14),
  ('theme-nebula',        'theme', 'Nebula',         'Magenta and indigo, like a far-off star cloud.',             290, true,  null, null, 15),
  ('theme-copper',        'theme', 'Copper',         'Burnished copper and bronze on warm charcoal.',              290, true,  null, null, 16),
  ('theme-sapphire',      'theme', 'Sapphire',       'Rich royal blue with silver highlights.',                    320, true,  null, null, 17),
  ('theme-lime',          'theme', 'Cyber lime',     'Electric lime and teal on near-black.',                      340, true,  null, null, 18),
  ('theme-prism',         'theme', 'Prism',          'A shifting spectrum on deep black. The rarest theme.',       900, true,  null, null, 19),
  ('theme-arctic',        'theme', 'Arctic',         'Icy blues and frost white. Unlocks at level 5.',               0, false, 5,    null, 20),
  ('theme-midnight-gold', 'theme', 'Midnight Gold',  'Black and gold. Unlocks at level 10.',                         0, false, 10,   null, 21),
  ('theme-obsidian',      'theme', 'Obsidian',       'Pure black with a violet edge. Earned by studying 100 hours.',  0, false, null, 'm-study-100h', 22),
  -- accent colours: change only the highlight colour, on top of any theme
  ('accent-coral',        'accent', 'Coral accent',     'Buttons, bars and highlights in warm coral.',             145, true,  null, null, 30),
  ('accent-mint',         'accent', 'Mint accent',      'Buttons, bars and highlights in fresh mint.',             145, true,  null, null, 31),
  ('accent-sky',          'accent', 'Sky accent',       'Buttons, bars and highlights in clear sky blue.',         145, true,  null, null, 32),
  ('accent-gold',         'accent', 'Gold accent',      'Buttons, bars and highlights in soft gold.',              170, true,  null, null, 33),
  ('accent-orchid',       'accent', 'Orchid accent',    'Buttons, bars and highlights in orchid purple.',          170, true,  null, null, 34),
  ('accent-ice',          'accent', 'Ice accent',       'Buttons, bars and highlights in pale ice white.',         195, true,  null, null, 35),
  -- clock faces
  ('clock-segment',       'clock', 'Segment digital',   'A seven-segment display, like a lab timer.',              180, true,  null, null, 40),
  ('clock-neon',          'clock', 'Neon digital',      'Outlined digits with a soft neon glow.',                  220, true,  null, null, 41),
  ('clock-minimal',       'clock', 'Minimal dial',      'A clean analogue dial: fine ticks, no numbers.',          180, true,  null, null, 42),
  ('clock-roman',         'clock', 'Roman dial',        'An analogue dial with Roman numerals.',                   240, true,  null, null, 43),
  ('clock-chrono',        'clock', 'Chronograph',       'An analogue dial with a seconds sub-dial and date window.', 360, true, null, null, 44),
  -- UI styles
  ('style-rounded',       'style', 'Soft corners',      'Rounder cards and buttons throughout APEX.',              145, true,  null, null, 50),
  ('style-compact',       'style', 'Compact',           'Tighter spacing so more fits on screen.',                 145, true,  null, null, 51),
  ('style-sharp',         'style', 'Sharp edges',       'Square corners for a crisp, technical look.',             145, true,  null, null, 52),
  ('style-outline',       'style', 'Outlined',          'Flat cards with clear outlines instead of shading.',      170, true,  null, null, 53),
  ('style-glass',         'style', 'Frosted glass',     'Translucent cards with a soft blur.',                     300, true,  null, null, 54),
  -- heading fonts (installed fonts only, so they work offline)
  ('font-serif',          'font', 'Serif headings',     'Page titles and headings in a classic book serif.',       160, true,  null, null, 60),
  ('font-mono',           'font', 'Mono headings',      'Page titles and headings in a coding monospace.',         160, true,  null, null, 61),
  ('font-rounded',        'font', 'Rounded headings',   'Page titles and headings in a friendly rounded face.',    190, true,  null, null, 62),
  -- app icons
  ('icon-ember',          'icon', 'Ember icon',         'A red-orange APEX icon.',                                 120, true,  null, null, 70),
  ('icon-glacier',        'icon', 'Glacier icon',       'An icy blue APEX icon.',                                  120, true,  null, null, 71),
  ('icon-forest',         'icon', 'Forest icon',        'A deep green APEX icon.',                                 120, true,  null, null, 72),
  ('icon-violet',         'icon', 'Violet icon',        'A violet APEX icon.',                                     145, true,  null, null, 73),
  ('icon-mono',           'icon', 'Mono icon',          'A black-and-white APEX icon.',                            180, true,  null, null, 74),
  ('icon-gold',           'icon', 'Gold icon',          'A gold APEX icon. Unlocks at level 15.',                    0, false, 15,   null, 75),
  -- profile badges: shown beside your level on Home and in Rewards
  ('badge-scholar',       'badge', 'Scholar badge',     'An open-book badge for steady learners.',                 120, true,  null, null, 80),
  ('badge-bolt',          'badge', 'Bolt badge',        'A lightning badge for fast starters.',                    120, true,  null, null, 81),
  ('badge-flame',         'badge', 'Flame badge',       'A flame for keeping a streak alive.',                     160, true,  null, null, 82),
  ('badge-target',        'badge', 'Bullseye badge',    'For planners who hit their targets.',                     160, true,  null, null, 83),
  ('badge-crown',         'badge', 'Crown badge',       'A crown. Earned with a 100-day study streak.',              0, false, null, 'm-streak-100', 84),
  ('badge-summit',        'badge', 'Summit badge',      'A mountain peak. Earned by reaching level 30.',             0, false, null, 'm-level-30', 85),
  -- profile frames: a ring around your player mark
  ('frame-steel',         'frame', 'Steel frame',       'A brushed-metal ring around your player mark.',           150, true,  null, null, 90),
  ('frame-ember',         'frame', 'Ember frame',       'A glowing red-orange ring.',                              200, true,  null, null, 91),
  ('frame-aurora',        'frame', 'Aurora frame',      'A ring that runs from teal to violet.',                   260, true,  null, null, 92),
  ('frame-gold',          'frame', 'Gold frame',        'A gold ring. Earned by studying 500 hours.',                0, false, null, 'm-study-500h', 93),
  ('frame-legend',        'frame', 'Legend frame',      'A prismatic ring. Earned by reaching level 50.',            0, false, null, 'm-level-50', 94),
  -- advanced analytics
  ('analytics-training-load', 'analytics', 'Training load & consistency', 'Weekly training days, streaks, rest balance and a load-change warning built from your workouts. Also earned by training on 30 different days.', 540, true, null, 'm-fit-days-30', 100),
  ('analytics-strength',  'analytics', 'Strength progress', 'Per-exercise volume and best-set trends and your personal records. Also earned with 50 strength sessions.', 480, true, null, 'm-strength-50', 101),
  ('analytics-endurance', 'analytics', 'Endurance insights', 'Weekly distance, pace trend and best efforts for runs and rides. Also earned by running 100 km.', 480, true, null, 'm-run-100', 102),
  ('analytics-football',  'analytics', 'Football insights', 'Minutes and ratings by position over time, and match versus training. Also earned with 1,000 football minutes.', 480, true, null, 'm-football-1000', 103),
  ('analytics-study',     'analytics', 'Study insights', 'Study-type mix per subject, best days of the week and a consistency score. Also earned by studying 50 hours.', 540, true, null, 'm-study-50h', 104)
on conflict (id) do update set kind = excluded.kind, name = excluded.name, description = excluded.description,
  price = excluded.price, purchasable = excluded.purchasable, unlock_level = excluded.unlock_level,
  unlock_milestone = excluded.unlock_milestone, sort = excluded.sort, active = true;

-- ---------------------------------------------------------------------
-- 7. THE CHALLENGE LIBRARY (edit here, then re-run this file)
--   short  = daily (rotates: one per area and tier each day)
--   medium = weekly (rotates: one per area and tier each week, Monday start)
--   long   = monthly (all shown, reset on the 1st) and milestones (lifetime)
-- Healthy by design: no daily challenge asks for more than 4 hours of study
-- (the 16-hour per-record cap is only a safety limit), fitness challenges
-- reward consistency and rest days rather than volume, and nothing rewards
-- skipping sleep or meals.
-- ---------------------------------------------------------------------
-- Milestones referenced by Store items must exist before the items point
-- at them; the items above are inserted first, so challenge rows that
-- unlock items reference ids that already exist.
insert into public.challenge_defs (id, cadence, duration, domain, title, description, metric, target, difficulty, reward, unlocks, sort) values
  -- ===== SHORT-TERM (today) =====
  -- study · easy
  ('d-study-60',      'daily', 'short', 'study',   'Hour of focus',        'Study for 60 minutes in total today.',                        'study_minutes', 60,  'easy', 4, null, 1),
  ('d-revision-1',    'daily', 'short', 'study',   'Look back',            'Log a Revision session today.',                                'revision_sessions', 1, 'easy', 4, null, 2),
  ('d-learn-1',       'daily', 'short', 'study',   'Something new',        'Log a Learning session today.',                                'learning_sessions', 1, 'easy', 4, null, 3),
  ('d-focus-1',       'daily', 'short', 'study',   'One clean block',      'Log one study session of 45 minutes or more today.',           'focus_sessions', 1, 'easy', 4, null, 4),
  -- study · moderate
  ('d-study-120',     'daily', 'short', 'study',   'Two-hour block',       'Study for 2 hours in total today.',                            'study_minutes', 120, 'moderate', 7, null, 10),
  ('d-paper-1',       'daily', 'short', 'study',   'Paper day',            'Log a Paper Solving session today.',                           'paper_sessions', 1, 'moderate', 7, null, 11),
  ('d-subjects-2',    'daily', 'short', 'study',   'Mix it up',            'Study 2 different subjects today.',                          'study_subjects', 2, 'moderate', 7, null, 12),
  ('d-focus-2',       'daily', 'short', 'study',   'Double block',         'Log two study sessions of 45 minutes or more today.',          'focus_sessions', 2, 'moderate', 7, null, 13),
  ('d-chapter-1',     'daily', 'short', 'study',   'Close a chapter',      'Mark a chapter as finished in a study record today.',          'chapters_done', 1, 'moderate', 7, null, 14),
  -- study · hard
  ('d-study-180',     'daily', 'short', 'study',   'Deep work',            'Study for 3 hours in total today.',                            'study_minutes', 180, 'hard', 12, null, 20),
  ('d-study-240',     'daily', 'short', 'study',   'Four-hour day',        'Study for 4 hours in total today, with breaks.',               'study_minutes', 240, 'hard', 14, null, 21),
  ('d-deep-1',        'daily', 'short', 'study',   'Ninety minutes',       'Log one study session of 90 minutes or more today.',           'deep_sessions', 1, 'hard', 12, null, 22),
  ('d-subjects-3',    'daily', 'short', 'study',   'Triple threat',        'Study 3 different subjects today.',                        'study_subjects', 3, 'hard', 12, null, 23),
  ('d-paper-2',       'daily', 'short', 'study',   'Two papers',           'Log two Paper Solving sessions today.',                        'paper_sessions', 2, 'hard', 12, null, 24),
  -- tests
  ('d-test-1',        'daily', 'short', 'tests',   'Check yourself',       'Record a test score today.',                                   'tests_logged', 1, 'easy', 4, null, 1),
  ('d-test-good-1',   'daily', 'short', 'tests',   'Solid score',          'Record a test today scoring 70% or more.',                     'tests_good', 1, 'moderate', 8, null, 2),
  -- fitness
  ('d-fit-1',         'daily', 'short', 'fitness', 'Move today',           'Log any workout today.',                                       'workouts', 1, 'easy', 4, null, 1),
  ('d-fit-log',       'daily', 'short', 'fitness', 'Train or recover',     'Log a workout or a planned rest day today.',                   'training_days', 1, 'easy', 4, null, 2),
  ('d-run-3',         'daily', 'short', 'fitness', 'Three kilometres',     'Run at least 3 km today.',                                     'run_km', 3, 'moderate', 7, null, 3),
  ('d-football-45',   'daily', 'short', 'fitness', 'On the pitch',         'Play 45 minutes of football today.',                           'football_minutes', 45, 'moderate', 7, null, 4),
  ('d-strength-1',    'daily', 'short', 'fitness', 'Strength session',     'Log a strength workout today.',                                'strength_sessions', 1, 'moderate', 7, null, 5),
  -- habits
  ('d-habit-1',       'daily', 'short', 'habits',  'Keep the chain',       'Complete one habit today.',                                    'habit_checkins', 1, 'easy', 4, null, 1),
  ('d-habit-3',       'daily', 'short', 'habits',  'Full routine',         'Complete three habit check-ins today.',                        'habit_checkins', 3, 'moderate', 7, null, 2),

  -- ===== MEDIUM-TERM (this week) =====
  -- study · easy
  ('w-study-5h',      'weekly', 'medium', 'study', 'Five-hour week',       'Study 5 hours in total this week.',                            'study_minutes', 300, 'easy', 15, null, 1),
  ('w-study-days-3',  'weekly', 'medium', 'study', 'Three study days',     'Study on 3 different days this week.',                         'study_days', 3, 'easy', 15, null, 2),
  -- study · moderate
  ('w-study-10h',     'weekly', 'medium', 'study', 'Ten-hour week',        'Study 10 hours in total this week.',                           'study_minutes', 600, 'moderate', 30, null, 10),
  ('w-study-days-5',  'weekly', 'medium', 'study', 'Five-day rhythm',      'Study on 5 different days this week.',                         'study_days', 5, 'moderate', 30, null, 11),
  ('w-revision-3',    'weekly', 'medium', 'study', 'Revision rhythm',      'Log 3 Revision sessions this week.',                           'revision_sessions', 3, 'moderate', 30, null, 12),
  ('w-subjects-3',    'weekly', 'medium', 'study', 'Broad week',           'Study at least 3 different subjects this week.',               'study_subjects', 3, 'moderate', 30, null, 13),
  ('w-chapters-2',    'weekly', 'medium', 'study', 'Two chapters',         'Finish 2 chapters this week.',                                 'chapters_done', 2, 'moderate', 30, null, 14),
  ('w-focus-5',       'weekly', 'medium', 'study', 'Five clean blocks',    'Log 5 study sessions of 45 minutes or more this week.',        'focus_sessions', 5, 'moderate', 30, null, 15),
  -- study · hard
  ('w-study-20h',     'weekly', 'medium', 'study', 'Twenty-hour week',     'Study 20 hours in total this week.',                           'study_minutes', 1200, 'hard', 50, null, 20),
  ('w-paper-3',       'weekly', 'medium', 'study', 'Exam conditions',      'Log 3 Paper Solving sessions this week.',                      'paper_sessions', 3, 'hard', 50, null, 21),
  ('w-deep-3',        'weekly', 'medium', 'study', 'Three deep sessions',  'Log 3 study sessions of 90 minutes or more this week.',        'deep_sessions', 3, 'hard', 50, null, 22),
  ('w-chapters-4',    'weekly', 'medium', 'study', 'Four chapters',        'Finish 4 chapters this week.',                                 'chapters_done', 4, 'hard', 50, null, 23),
  ('w-subject-8h',    'weekly', 'medium', 'study', 'Subject sprint',       'Study one subject for 8 hours in total this week.',            'subject_best_minutes', 480, 'hard', 50, null, 24),
  ('w-study-days-6',  'weekly', 'medium', 'study', 'Six-day week',         'Study on 6 different days this week.',                         'study_days', 6, 'hard', 50, null, 25),
  -- study · extreme
  ('w-study-30h',     'weekly', 'medium', 'study', 'Thirty-hour week',     'Study 30 hours in total this week (about 4 hours a day).',     'study_minutes', 1800, 'extreme', 80, null, 30),
  ('w-paper-5',       'weekly', 'medium', 'study', 'Mock week',            'Log 5 Paper Solving sessions this week.',                      'paper_sessions', 5, 'extreme', 80, null, 31),
  ('w-streak-7',      'weekly', 'medium', 'study', 'Every single day',     'Study on all 7 days of this week.',                            'study_streak', 7, 'extreme', 80, null, 32),
  ('w-revision-6',    'weekly', 'medium', 'study', 'Revision marathon',    'Log 6 Revision sessions this week.',                           'revision_sessions', 6, 'extreme', 80, null, 33),
  -- tests
  ('w-tests-1',       'weekly', 'medium', 'tests', 'Test yourself',        'Record at least one test this week.',                          'tests_logged', 1, 'easy', 15, null, 1),
  ('w-tests-2',       'weekly', 'medium', 'tests', 'Two tests',            'Record 2 tests this week.',                                    'tests_logged', 2, 'moderate', 30, null, 2),
  ('w-tests-subj-2',  'weekly', 'medium', 'tests', 'Spread the checks',    'Record tests in 2 different subjects this week.',              'test_subjects', 2, 'moderate', 30, null, 3),
  ('w-tests-3',       'weekly', 'medium', 'tests', 'Three tests',          'Record 3 tests this week.',                                    'tests_logged', 3, 'hard', 45, null, 4),
  ('w-tests-good-2',  'weekly', 'medium', 'tests', 'Two solid scores',     'Record 2 tests this week scoring 70% or more.',                'tests_good', 2, 'hard', 45, null, 5),
  ('w-tests-great-1', 'weekly', 'medium', 'tests', 'Top marks',            'Record a test this week scoring 90% or more.',                 'tests_great', 1, 'hard', 45, null, 6),
  ('w-tests-5',       'weekly', 'medium', 'tests', 'Test week',            'Record 5 tests this week.',                                    'tests_logged', 5, 'extreme', 75, null, 7),
  -- fitness
  ('w-rest-1',        'weekly', 'medium', 'fitness', 'Recovery counts',    'Log at least one planned rest day this week.',                 'rest_days', 1, 'easy', 15, null, 1),
  ('w-fit-days-3',    'weekly', 'medium', 'fitness', 'Three training days','Train on 3 different days this week.',                         'active_days', 3, 'moderate', 30, null, 2),
  ('w-strength-2',    'weekly', 'medium', 'fitness', 'Two strength days',  'Log 2 strength workouts this week.',                           'strength_sessions', 2, 'moderate', 30, null, 3),
  ('w-fit-days-4',    'weekly', 'medium', 'fitness', 'Four training days', 'Train on 4 different days this week, with rest in between.',   'active_days', 4, 'hard', 45, null, 4),
  ('w-run-12',        'weekly', 'medium', 'fitness', 'Twelve kilometres',  'Run 12 km in total this week.',                                'run_km', 12, 'hard', 45, null, 5),
  ('w-football-120',  'weekly', 'medium', 'fitness', 'Two hours of football', 'Play 120 minutes of football this week.',                   'football_minutes', 120, 'hard', 45, null, 6),
  -- habits
  ('w-habit-days-5',  'weekly', 'medium', 'habits', 'Steady habits',       'Complete habits on 5 different days this week.',               'habit_days', 5, 'moderate', 30, null, 1),
  ('w-habit-15',      'weekly', 'medium', 'habits', 'Fifteen check-ins',   'Complete 15 habit check-ins this week.',                       'habit_checkins', 15, 'moderate', 30, null, 2),
  ('w-habit-streak-7','weekly', 'medium', 'habits', 'Unbroken week',       'Complete at least one habit on all 7 days of this week.',      'habit_streak', 7, 'hard', 45, null, 3),
  -- planning
  ('w-targets-1',     'weekly', 'medium', 'planning', 'Target hit',        'Complete a monthly target this week (one set on an earlier day).', 'targets_done', 1, 'moderate', 25, null, 1),
  ('w-targets-3',     'weekly', 'medium', 'planning', 'Three targets hit', 'Complete 3 monthly targets this week (set on earlier days).',  'targets_done', 3, 'hard', 45, null, 2),

  -- ===== LONG-TERM: THIS MONTH =====
  -- study
  ('mo-study-20h',    'monthly', 'long', 'study', 'Twenty-hour month',    'Study 20 hours in total this month.',                          'study_minutes', 1200, 'moderate', 35, null, 1),
  ('mo-study-days-12','monthly', 'long', 'study', 'Twelve study days',    'Study on 12 different days this month.',                       'study_days', 12, 'moderate', 35, null, 2),
  ('mo-study-40h',    'monthly', 'long', 'study', 'Forty-hour month',     'Study 40 hours in total this month.',                          'study_minutes', 2400, 'hard', 70, null, 10),
  ('mo-study-days-20','monthly', 'long', 'study', 'Twenty study days',    'Study on 20 different days this month.',                       'study_days', 20, 'hard', 70, null, 11),
  ('mo-paper-8',      'monthly', 'long', 'study', 'Eight papers',         'Log 8 Paper Solving sessions this month.',                     'paper_sessions', 8, 'hard', 70, null, 12),
  ('mo-revision-12',  'monthly', 'long', 'study', 'Revision habit',       'Log 12 Revision sessions this month.',                         'revision_sessions', 12, 'hard', 70, null, 13),
  ('mo-chapters-8',   'monthly', 'long', 'study', 'Eight chapters',       'Finish 8 chapters this month.',                                'chapters_done', 8, 'hard', 70, null, 14),
  ('mo-subjects-4',   'monthly', 'long', 'study', 'All-rounder',          'Study at least 4 different subjects this month.',              'study_subjects', 4, 'moderate', 35, null, 15),
  ('mo-study-80h',    'monthly', 'long', 'study', 'Eighty-hour month',    'Study 80 hours in total this month.',                          'study_minutes', 4800, 'extreme', 120, null, 20),
  ('mo-study-days-26','monthly', 'long', 'study', 'Nearly every day',     'Study on 26 different days this month.',                       'study_days', 26, 'extreme', 120, null, 21),
  ('mo-paper-15',     'monthly', 'long', 'study', 'Fifteen papers',       'Log 15 Paper Solving sessions this month.',                    'paper_sessions', 15, 'extreme', 120, null, 22),
  ('mo-deep-12',      'monthly', 'long', 'study', 'Twelve deep sessions', 'Log 12 study sessions of 90 minutes or more this month.',      'deep_sessions', 12, 'extreme', 120, null, 23),
  ('mo-streak-14',    'monthly', 'long', 'study', 'Fortnight streak',     'Study 14 days in a row within this month.',                    'study_streak', 14, 'extreme', 120, null, 24),
  ('mo-chapters-15',  'monthly', 'long', 'study', 'Fifteen chapters',     'Finish 15 chapters this month.',                               'chapters_done', 15, 'extreme', 120, null, 25),
  ('mo-study-120h',   'monthly', 'long', 'study', 'Summit month',         'Study 120 hours this month (about 4 hours a day).',            'study_minutes', 7200, 'legendary', 220, null, 30),
  ('mo-paper-25',     'monthly', 'long', 'study', 'Paper machine',        'Log 25 Paper Solving sessions this month.',                    'paper_sessions', 25, 'legendary', 220, null, 31),
  ('mo-subject-30h',  'monthly', 'long', 'study', 'Subject mastery',      'Study one subject for 30 hours in total this month.',          'subject_best_minutes', 1800, 'legendary', 220, null, 32),
  -- tests
  ('mo-tests-6',      'monthly', 'long', 'tests', 'Six tests',            'Record 6 tests this month.',                                   'tests_logged', 6, 'hard', 70, null, 1),
  ('mo-tests-12',     'monthly', 'long', 'tests', 'Twelve tests',         'Record 12 tests this month.',                                  'tests_logged', 12, 'extreme', 120, null, 2),
  ('mo-tests-good-8', 'monthly', 'long', 'tests', 'Consistent scorer',    'Record 8 tests this month scoring 70% or more.',               'tests_good', 8, 'extreme', 120, null, 3),
  ('mo-tests-great-5','monthly', 'long', 'tests', 'Top of the class',     'Record 5 tests this month scoring 90% or more.',               'tests_great', 5, 'legendary', 220, null, 4),
  -- fitness
  ('mo-rest-4',       'monthly', 'long', 'fitness', 'Planned recovery',   'Log at least 4 planned rest days this month.',                 'rest_days', 4, 'easy', 20, null, 1),
  ('mo-fit-days-8',   'monthly', 'long', 'fitness', 'Eight training days','Train on 8 different days this month.',                        'active_days', 8, 'moderate', 35, null, 2),
  ('mo-fit-days-14',  'monthly', 'long', 'fitness', 'Fourteen training days', 'Train on 14 different days this month.',                   'active_days', 14, 'hard', 70, null, 3),
  ('mo-run-40',       'monthly', 'long', 'fitness', 'Forty kilometres',   'Run 40 km in total this month.',                               'run_km', 40, 'hard', 70, null, 4),
  ('mo-fit-days-18',  'monthly', 'long', 'fitness', 'Athlete month',      'Train on 18 different days this month, keeping rest days.',    'active_days', 18, 'extreme', 120, null, 5),
  -- habits
  ('mo-habit-days-20','monthly', 'long', 'habits', 'Twenty habit days',   'Complete habits on 20 different days this month.',             'habit_days', 20, 'hard', 70, null, 1),
  ('mo-habit-60',     'monthly', 'long', 'habits', 'Sixty check-ins',     'Complete 60 habit check-ins this month.',                      'habit_checkins', 60, 'extreme', 120, null, 2),
  ('mo-habit-streak-21','monthly','long','habits', 'Three-week chain',    'Complete a habit 21 days in a row within this month.',         'habit_streak', 21, 'extreme', 120, null, 3),
  -- planning
  ('mo-targets-3',    'monthly', 'long', 'planning', 'Three targets',     'Complete 3 monthly targets this month (set on earlier days).', 'targets_done', 3, 'moderate', 35, null, 1),
  ('mo-targets-6',    'monthly', 'long', 'planning', 'Six targets',       'Complete 6 monthly targets this month (set on earlier days).', 'targets_done', 6, 'hard', 70, null, 2),
  ('mo-goal-1',       'monthly', 'long', 'planning', 'Goal reached',      'Complete a long-term goal this month (one set on an earlier day).', 'goals_done', 1, 'extreme', 120, null, 3),

  -- ===== LONG-TERM: MILESTONES (lifetime, claimed once) =====
  -- study
  ('m-study-10h',     'milestone', 'long', 'study', 'First ten hours',    'Study 10 hours in total.',                     'study_minutes', 600,   'easy',     30,  null, 1),
  ('m-study-50h',     'milestone', 'long', 'study', 'Fifty hours',        'Study 50 hours in total.',                     'study_minutes', 3000,  'hard',     100, 'analytics-study', 2),
  ('m-study-100h',    'milestone', 'long', 'study', 'Century',            'Study 100 hours in total.',                    'study_minutes', 6000,  'extreme',  200, 'theme-obsidian', 3),
  ('m-study-250h',    'milestone', 'long', 'study', 'Two hundred fifty',  'Study 250 hours in total.',                    'study_minutes', 15000, 'extreme',  300, null, 4),
  ('m-study-500h',    'milestone', 'long', 'study', 'Five hundred hours', 'Study 500 hours in total.',                    'study_minutes', 30000, 'legendary', 400, 'frame-gold', 5),
  ('m-study-1000h',   'milestone', 'long', 'study', 'Thousand hours',     'Study 1,000 hours in total.',                  'study_minutes', 60000, 'legendary', 500, null, 6),
  ('m-study-days-30', 'milestone', 'long', 'study', 'Thirty study days',  'Study on 30 different days.',                  'study_days', 30,      'moderate', 80,  null, 7),
  ('m-study-days-100','milestone', 'long', 'study', 'Hundred study days', 'Study on 100 different days.',                 'study_days', 100,     'extreme',  200, null, 8),
  ('m-study-days-365','milestone', 'long', 'study', 'A year of study',    'Study on 365 different days.',                 'study_days', 365,     'legendary', 450, null, 9),
  ('m-paper-10',      'milestone', 'long', 'study', 'Ten papers',         'Log 10 Paper Solving sessions.',               'paper_sessions', 10,  'moderate', 60,  null, 10),
  ('m-paper-50',      'milestone', 'long', 'study', 'Fifty papers',       'Log 50 Paper Solving sessions.',               'paper_sessions', 50,  'hard',     150, null, 11),
  ('m-paper-100',     'milestone', 'long', 'study', 'Hundred papers',     'Log 100 Paper Solving sessions.',              'paper_sessions', 100, 'extreme',  250, null, 12),
  ('m-paper-200',     'milestone', 'long', 'study', 'Paper legend',       'Log 200 Paper Solving sessions.',              'paper_sessions', 200, 'legendary', 400, null, 13),
  ('m-revision-50',   'milestone', 'long', 'study', 'Fifty revisions',    'Log 50 Revision sessions.',                    'revision_sessions', 50,  'hard',    120, null, 14),
  ('m-revision-200',  'milestone', 'long', 'study', 'Revision master',    'Log 200 Revision sessions.',                   'revision_sessions', 200, 'extreme', 250, null, 15),
  ('m-chapters-25',   'milestone', 'long', 'study', 'Twenty-five chapters','Finish 25 chapters.',                         'chapters_done', 25,  'hard',     120, null, 16),
  ('m-chapters-100',  'milestone', 'long', 'study', 'Hundred chapters',   'Finish 100 chapters.',                         'chapters_done', 100, 'extreme',  250, null, 17),
  ('m-deep-50',       'milestone', 'long', 'study', 'Fifty deep sessions','Log 50 study sessions of 90 minutes or more.', 'deep_sessions', 50,  'extreme',  200, null, 18),
  ('m-subjects-5',    'milestone', 'long', 'study', 'Five subjects',      'Study 5 different subjects.',                  'study_subjects', 5,   'easy',     25,  null, 19),
  ('m-streak-30',     'milestone', 'long', 'study', 'Thirty-day streak',  'Study 30 days in a row.',                      'study_streak', 30,    'extreme',  250, null, 20),
  ('m-streak-100',    'milestone', 'long', 'study', 'Hundred-day streak', 'Study 100 days in a row.',                     'study_streak', 100,   'legendary', 500, 'badge-crown', 21),
  -- tests
  ('m-tests-10',      'milestone', 'long', 'tests', 'Ten tests',          'Record 10 tests.',                             'tests_logged', 10,  'moderate', 60,  null, 1),
  ('m-tests-50',      'milestone', 'long', 'tests', 'Fifty tests',        'Record 50 tests.',                             'tests_logged', 50,  'hard',     150, null, 2),
  ('m-tests-100',     'milestone', 'long', 'tests', 'Hundred tests',      'Record 100 tests.',                            'tests_logged', 100, 'extreme',  250, null, 3),
  ('m-tests-good-25', 'milestone', 'long', 'tests', 'Reliable scorer',    'Record 25 tests scoring 70% or more.',         'tests_good', 25,    'hard',     150, null, 4),
  ('m-tests-great-10','milestone', 'long', 'tests', 'Ten top scores',     'Record 10 tests scoring 90% or more.',         'tests_great', 10,   'hard',     150, null, 5),
  -- fitness
  ('m-fit-days-10',   'milestone', 'long', 'fitness', 'Ten training days',   'Train on 10 different days.',               'active_days', 10,     'moderate', 50,  null, 1),
  ('m-fit-days-30',   'milestone', 'long', 'fitness', 'Thirty training days','Train on 30 different days.',               'active_days', 30,     'hard',     120, 'analytics-training-load', 2),
  ('m-fit-days-100',  'milestone', 'long', 'fitness', 'Hundred training days','Train on 100 different days.',             'active_days', 100,    'extreme',  250, null, 3),
  ('m-strength-50',   'milestone', 'long', 'fitness', 'Fifty sessions',      'Log 50 strength sessions.',                 'strength_sessions', 50, 'hard', 120, 'analytics-strength', 4),
  ('m-strength-200',  'milestone', 'long', 'fitness', 'Iron habit',          'Log 200 strength sessions.',                'strength_sessions', 200, 'extreme', 250, null, 5),
  ('m-run-100',       'milestone', 'long', 'fitness', 'Hundred kilometres',  'Run 100 km in total.',                      'run_km', 100,          'hard',     120, 'analytics-endurance', 6),
  ('m-run-500',       'milestone', 'long', 'fitness', 'Five hundred kilometres', 'Run 500 km in total.',                  'run_km', 500,          'legendary', 400, null, 7),
  ('m-football-1000', 'milestone', 'long', 'fitness', 'A thousand minutes',  'Play 1,000 minutes of football.',           'football_minutes', 1000, 'hard', 120, 'analytics-football', 8),
  ('m-rest-10',       'milestone', 'long', 'fitness', 'Smart recovery',      'Log 10 planned rest days.',                 'rest_days', 10,        'easy',     40,  null, 9),
  ('m-rest-50',       'milestone', 'long', 'fitness', 'Recovery pro',        'Log 50 planned rest days.',                 'rest_days', 50,        'hard',     120, null, 10),
  -- habits
  ('m-habit-100',     'milestone', 'long', 'habits', 'Hundred check-ins',    'Complete 100 habit check-ins.',             'habit_checkins', 100, 'moderate', 80,  null, 1),
  ('m-habit-500',     'milestone', 'long', 'habits', 'Five hundred check-ins','Complete 500 habit check-ins.',            'habit_checkins', 500, 'extreme',  250, null, 2),
  ('m-habit-days-100','milestone', 'long', 'habits', 'Hundred habit days',   'Complete habits on 100 different days.',    'habit_days', 100,     'hard',     150, null, 3),
  ('m-habit-streak-30','milestone','long', 'habits', 'Thirty-day chain',     'Complete a habit 30 days in a row.',        'habit_streak', 30,    'extreme',  250, null, 4),
  -- planning
  ('m-targets-10',    'milestone', 'long', 'planning', 'Ten targets',        'Complete 10 monthly targets (set on earlier days).',  'targets_done', 10, 'moderate', 60,  null, 1),
  ('m-targets-50',    'milestone', 'long', 'planning', 'Fifty targets',      'Complete 50 monthly targets (set on earlier days).',  'targets_done', 50, 'hard',     150, null, 2),
  ('m-goals-1',       'milestone', 'long', 'planning', 'First goal',         'Complete your first long-term goal (set on an earlier day).', 'goals_done', 1, 'moderate', 60, null, 3),
  ('m-goals-5',       'milestone', 'long', 'planning', 'Five goals',         'Complete 5 long-term goals (set on earlier days).',   'goals_done', 5,  'extreme',  250, null, 4),
  -- progress (your APEX level)
  ('m-level-5',       'milestone', 'long', 'progress', 'Level 5',            'Reach level 5.',                            'player_level', 5,  'easy',      30,  null, 1),
  ('m-level-10',      'milestone', 'long', 'progress', 'Level 10',           'Reach level 10.',                           'player_level', 10, 'moderate',  60,  null, 2),
  ('m-level-20',      'milestone', 'long', 'progress', 'Level 20',           'Reach level 20.',                           'player_level', 20, 'hard',      150, null, 3),
  ('m-level-30',      'milestone', 'long', 'progress', 'Level 30',           'Reach level 30.',                           'player_level', 30, 'extreme',   250, 'badge-summit', 4),
  ('m-level-50',      'milestone', 'long', 'progress', 'Level 50',           'Reach level 50.',                           'player_level', 50, 'legendary', 500, 'frame-legend', 5)
on conflict (id) do update set cadence = excluded.cadence, duration = excluded.duration, domain = excluded.domain, title = excluded.title,
  description = excluded.description, metric = excluded.metric, target = excluded.target, difficulty = excluded.difficulty,
  reward = excluded.reward, unlocks = excluded.unlocks, sort = excluded.sort, active = true;

-- 5.8: replaced or retired challenges. Rows stay (past claims point at
-- them); they are only switched off.
update public.challenge_defs set active = false
 where domain = 'tasks';   -- Task Control is removed in 5.8

-- Make the API notice the replaced functions straight away.
notify pgrst, 'reload schema';
