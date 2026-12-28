-- =====================================================================
-- APEX 5.6 — Supabase schema
--
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- It is safe to run more than once: every object is created with
-- IF NOT EXISTS or CREATE OR REPLACE, and nothing is dropped.
--
-- What it creates
--   profiles          one row per player: 10-digit Player ID, username
--   sync_records      every synced record, one row per (player, collection, id)
--   cloud_backups     full snapshots, kept about 15 days
--   pyq_papers        the PYQ catalogue (public, read-only to players)
--   login_attempts    failed username logins, for lockout (no client access)
--
-- Security model
--   * Row Level Security is ON for every table. A player can read only rows
--     whose user_id is their own auth.uid().
--   * Players cannot INSERT/UPDATE/DELETE any table directly. Every write
--     goes through a SECURITY DEFINER function below that checks auth.uid(),
--     validates the input and applies the rule (for example "a newer change
--     always beats an older one").
--   * Nothing here needs, or exposes, the service_role key. The app only
--     ever has the public anon key.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1. PROFILES AND PLAYER IDS
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  player_id   text not null unique check (player_id ~ '^[1-9][0-9]{9}$'),
  username    text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists profiles_username_ci on public.profiles (lower(username));
alter table public.profiles enable row level security;

drop policy if exists "profiles: read own" on public.profiles;
create policy "profiles: read own" on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));

revoke insert, update, delete on public.profiles from anon, authenticated;
revoke select on public.profiles from anon;

-- Usernames that could be mistaken for staff or the system.
create or replace function public.apex_username_reserved(p text)
returns boolean language sql immutable set search_path = '' as $$
  select lower(p) = any (array['admin','administrator','apex','support','system','root',
                               'moderator','mod','staff','help','official','null','undefined'])
$$;

create or replace function public.apex_username_problem(p text)
returns text language plpgsql stable set search_path = '' as $$
begin
  if p is null or p !~ '^[A-Za-z0-9_]{3,20}$' then
    return 'Usernames are 3–20 characters: letters, numbers and _ only.';
  end if;
  if public.apex_username_reserved(p) then
    return 'That username is reserved.';
  end if;
  if exists (select 1 from public.profiles where lower(username) = lower(p)) then
    return 'That username is taken.';
  end if;
  return null;
end $$;

-- A random 10-digit Player ID, first digit 1-9, from a cryptographic source.
create or replace function public.apex_random_player_id()
returns text language plpgsql volatile set search_path = '' as $$
declare n numeric;
begin
  n := ('x' || encode(extensions.gen_random_bytes(7), 'hex'))::bit(56)::bigint;
  return (1000000000 + mod(n, 9000000000))::bigint::text;
end $$;

-- Runs when Supabase Auth creates a user. The username arrives in the
-- sign-up metadata. An invalid or taken username aborts the sign-up, so a
-- user can never exist without a profile. Player ID collisions are retried.
create or replace function public.apex_handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  wanted  text := new.raw_user_meta_data ->> 'username';
  problem text;
  tries   int  := 0;
begin
  if wanted is null or wanted = '' then
    wanted := 'player_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  problem := public.apex_username_problem(wanted);
  if problem is not null then
    raise exception 'APEX_USERNAME: %', problem using errcode = 'P0001';
  end if;
  loop
    begin
      insert into public.profiles (user_id, player_id, username)
      values (new.id, public.apex_random_player_id(), wanted);
      exit;
    exception when unique_violation then
      -- Either the Player ID collided (retry with a new one) or the username
      -- was taken a moment ago by a parallel sign-up (report it).
      if exists (select 1 from public.profiles where lower(username) = lower(wanted)) then
        raise exception 'APEX_USERNAME: That username is taken.' using errcode = 'P0001';
      end if;
      tries := tries + 1;
      if tries > 25 then
        raise exception 'APEX: could not allocate a unique Player ID' using errcode = 'P0001';
      end if;
    end;
  end loop;
  return new;
end $$;

drop trigger if exists apex_on_auth_user_created on auth.users;
create trigger apex_on_auth_user_created
  after insert on auth.users
  for each row execute function public.apex_handle_new_user();

-- Is a username free? (Like any sign-up form, this reveals whether a name
-- is in use. It never reveals anything else about the account.)
create or replace function public.username_available(p_username text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare problem text := public.apex_username_problem(p_username);
begin
  return jsonb_build_object('available', problem is null, 'message', problem);
end $$;

-- ---------------------------------------------------------------------
-- 2. LOGGING IN WITH A USERNAME
-- Supabase Auth signs in with an email. This function swaps a username for
-- its email ONLY when the password is also correct, so a username alone
-- never reveals anyone's email. It checks the password against Supabase
-- Auth's own bcrypt hash. Repeated failures lock the username for 15
-- minutes; a lookup for an unknown username costs the same bcrypt work, so
-- timing does not reveal which usernames exist.
-- ---------------------------------------------------------------------
create table if not exists public.login_attempts (
  username_key  text primary key,
  failures      int not null default 0,
  window_start  timestamptz not null default now()
);
alter table public.login_attempts enable row level security;   -- no policies: no client access
revoke all on public.login_attempts from anon, authenticated;

create or replace function public.login_email_for_username(p_username text, p_password text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  k       text := lower(coalesce(p_username, ''));
  rec     public.login_attempts;
  u_email text;
  u_hash  text;
  ok      boolean;
begin
  if length(k) < 3 or length(k) > 20 or coalesce(length(p_password), 0) = 0 or length(p_password) > 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  select * into rec from public.login_attempts where username_key = k;
  if found and rec.window_start > now() - interval '15 minutes' and rec.failures >= 8 then
    return jsonb_build_object('ok', false, 'error', 'locked',
      'retry_after_seconds', ceil(extract(epoch from (rec.window_start + interval '15 minutes' - now())))::int);
  end if;

  select u.email, u.encrypted_password into u_email, u_hash
    from public.profiles p join auth.users u on u.id = p.user_id
   where lower(p.username) = k;

  if u_hash is null then
    -- Same cost as a real check.
    perform extensions.crypt(p_password, extensions.gen_salt('bf', 10));
    ok := false;
  else
    ok := extensions.crypt(p_password, u_hash) = u_hash;
  end if;

  if ok then
    delete from public.login_attempts where username_key = k;
    return jsonb_build_object('ok', true, 'email', u_email);
  end if;

  insert into public.login_attempts as a (username_key, failures, window_start)
  values (k, 1, now())
  on conflict (username_key) do update
    set failures     = case when a.window_start > now() - interval '15 minutes' then a.failures + 1 else 1 end,
        window_start = case when a.window_start > now() - interval '15 minutes' then a.window_start else now() end;
  return jsonb_build_object('ok', false, 'error', 'invalid');
end $$;

-- The signed-in player's own profile.
create or replace function public.my_profile()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); r record;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select p.player_id, p.username, p.created_at, u.email
    into r from public.profiles p join auth.users u on u.id = p.user_id where p.user_id = me;
  if not found then raise exception 'profile missing' using errcode = 'P0002'; end if;
  return jsonb_build_object('player_id', r.player_id, 'username', r.username,
                            'email', r.email, 'created_at', r.created_at);
end $$;

create or replace function public.change_username(p_username text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); current_name text; problem text;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select username into current_name from public.profiles where user_id = me;
  if lower(current_name) = lower(p_username) and current_name <> p_username then
    problem := case when p_username ~ '^[A-Za-z0-9_]{3,20}$' then null else 'Usernames are 3–20 characters: letters, numbers and _ only.' end;
  else
    problem := public.apex_username_problem(p_username);
  end if;
  if problem is not null then return jsonb_build_object('ok', false, 'message', problem); end if;
  update public.profiles set username = p_username, updated_at = now() where user_id = me;
  return jsonb_build_object('ok', true, 'username', p_username);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'message', 'That username is taken.');
end $$;

-- ---------------------------------------------------------------------
-- 3. SYNC
-- One row per record. `modified_at` is when the record was last changed
-- (device time corrected to server time by the app). `seq` increases on
-- every accepted write, so a device can ask "what changed since N".
-- Deletions are kept as tombstones (deleted = true) so they reach devices
-- that were offline.
-- ---------------------------------------------------------------------
create sequence if not exists public.sync_seq;

create table if not exists public.sync_records (
  user_id           uuid not null references auth.users (id) on delete cascade,
  collection        text not null check (collection ~ '^[A-Za-z0-9_]{1,40}$'),
  record_id         text not null check (length(record_id) between 1 and 200),
  data              jsonb,
  deleted           boolean not null default false,
  modified_at       timestamptz not null,
  device_id         text not null default '',
  seq               bigint not null default nextval('public.sync_seq'),
  server_updated_at timestamptz not null default now(),
  primary key (user_id, collection, record_id)
);
create index if not exists sync_records_user_seq on public.sync_records (user_id, seq);
alter table public.sync_records enable row level security;

drop policy if exists "sync: read own" on public.sync_records;
create policy "sync: read own" on public.sync_records
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.sync_records from anon, authenticated;
revoke select on public.sync_records from anon;

-- Collections the app may write. Anything else is refused, so later server-
-- owned data (Apex Credits in Part 3) can never be written through sync.
create or replace function public.apex_sync_collection_ok(c text)
returns boolean language sql immutable set search_path = '' as $$
  select c = any (array['doc','study','tasks','habits','habitLogs','fitness','xpLedger',
                        'testScores','financeTx','specialDays','quotes',
                        -- 5.7: daily targets, their check-offs, monthly study targets
                        'targets','targetLog','monthTargets'])
$$;

-- Push local changes. p_changes is an array of
--   { "c": collection, "id": record id, "d": data or null,
--     "del": true|false, "m": ISO time of the change }
-- A change is applied only if it is NEWER than what the server holds (equal
-- times are settled by device id, so every device reaches the same answer).
-- Older changes are not applied; the server's newer copy is returned so the
-- device can adopt it. Nothing newer is ever overwritten by something older.
create or replace function public.sync_push(p_changes jsonb, p_device text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  me       uuid := auth.uid();
  ch       jsonb;
  m        timestamptz;
  applied  jsonb := '[]'::jsonb;
  stale    jsonb := '[]'::jsonb;
  rejected jsonb := '[]'::jsonb;
  srow     public.sync_records;
  dev      text := left(coalesce(p_device, ''), 64);
  n        int := 0;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if jsonb_typeof(p_changes) <> 'array' then raise exception 'changes must be an array' using errcode = '22023'; end if;
  if jsonb_array_length(p_changes) > 500 then raise exception 'at most 500 changes per push' using errcode = '22023'; end if;

  for ch in select * from jsonb_array_elements(p_changes) loop
    n := n + 1;
    if not public.apex_sync_collection_ok(ch->>'c')
       or coalesce(length(ch->>'id'), 0) not between 1 and 200
       or (ch ? 'd' and ch->'d' <> 'null'::jsonb and octet_length((ch->'d')::text) > 262144) then
      rejected := rejected || jsonb_build_object('c', ch->>'c', 'id', ch->>'id', 'reason', 'invalid');
      continue;
    end if;
    begin
      m := (ch->>'m')::timestamptz;
    exception when others then
      rejected := rejected || jsonb_build_object('c', ch->>'c', 'id', ch->>'id', 'reason', 'bad time');
      continue;
    end;
    -- A device clock that is ahead must not make its changes win for ever.
    if m > now() then m := now(); end if;

    insert into public.sync_records as s (user_id, collection, record_id, data, deleted, modified_at, device_id)
    values (me, ch->>'c', ch->>'id',
            case when coalesce((ch->>'del')::boolean, false) then null else ch->'d' end,
            coalesce((ch->>'del')::boolean, false), m, dev)
    on conflict (user_id, collection, record_id) do update
      set data = excluded.data, deleted = excluded.deleted, modified_at = excluded.modified_at,
          device_id = excluded.device_id, seq = nextval('public.sync_seq'), server_updated_at = now()
      where s.modified_at < excluded.modified_at
         or (s.modified_at = excluded.modified_at and s.device_id < excluded.device_id)
    returning * into srow;

    if found then
      applied := applied || jsonb_build_object('c', srow.collection, 'id', srow.record_id, 'seq', srow.seq);
    else
      select * into srow from public.sync_records
       where user_id = me and collection = ch->>'c' and record_id = ch->>'id';
      stale := stale || jsonb_build_object('c', srow.collection, 'id', srow.record_id, 'd', srow.data,
                                           'del', srow.deleted, 'm', srow.modified_at, 'seq', srow.seq);
    end if;
  end loop;

  return jsonb_build_object('applied', applied, 'stale', stale, 'rejected', rejected, 'now', now());
end $$;

-- Everything that changed after p_since, oldest first, a page at a time.
create or replace function public.sync_pull(p_since bigint, p_limit int default 500)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); lim int := least(greatest(coalesce(p_limit, 500), 1), 1000); rows jsonb; last bigint; more boolean;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('c', collection, 'id', record_id, 'd', data, 'del', deleted,
                                               'm', modified_at, 'seq', seq) order by seq), '[]'::jsonb),
         max(seq)
    into rows, last
    from (select * from public.sync_records
           where user_id = me and seq > coalesce(p_since, 0)
           order by seq limit lim) t;
  select exists (select 1 from public.sync_records where user_id = me and seq > coalesce(last, p_since, 0)) into more;
  return jsonb_build_object('rows', rows, 'next', coalesce(last, p_since, 0), 'more', more, 'now', now());
end $$;

-- ---------------------------------------------------------------------
-- 4. CLOUD BACKUPS
-- Full snapshots of a player's data. Automatic backups are taken at most
-- once every 20 hours and skipped when nothing changed since the last one
-- (same checksum). Backups older than 15 days are removed, EXCEPT that the
-- three newest are always kept, so the only copy is never deleted.
-- ---------------------------------------------------------------------
create table if not exists public.cloud_backups (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  kind         text not null check (kind in ('auto', 'manual', 'pre-restore')),
  app_version  text,
  device_id    text,
  size_bytes   int not null,
  checksum     text not null,
  summary      jsonb,
  payload      jsonb not null
);
create index if not exists cloud_backups_user_time on public.cloud_backups (user_id, created_at desc);
alter table public.cloud_backups enable row level security;
drop policy if exists "backups: read own" on public.cloud_backups;
create policy "backups: read own" on public.cloud_backups
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.cloud_backups from anon, authenticated;
revoke select on public.cloud_backups from anon;

create or replace function public.backup_create(p_payload jsonb, p_checksum text, p_kind text,
                                                p_app_version text, p_device text, p_summary jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  me     uuid := auth.uid();
  size   int  := octet_length(p_payload::text);
  latest public.cloud_backups;
  new_id uuid;
  pruned int  := 0;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if p_kind not in ('auto', 'manual', 'pre-restore') then raise exception 'bad kind' using errcode = '22023'; end if;
  if size > 8 * 1024 * 1024 then
    return jsonb_build_object('ok', false, 'error', 'too_large', 'size_bytes', size);
  end if;

  select * into latest from public.cloud_backups where user_id = me order by created_at desc limit 1;
  if found and latest.checksum = p_checksum then
    return jsonb_build_object('ok', true, 'duplicate', true, 'id', latest.id, 'created_at', latest.created_at);
  end if;
  if p_kind = 'auto' and exists (select 1 from public.cloud_backups
                                  where user_id = me and kind = 'auto' and created_at > now() - interval '20 hours') then
    return jsonb_build_object('ok', true, 'skipped', 'recent');
  end if;

  insert into public.cloud_backups (user_id, kind, app_version, device_id, size_bytes, checksum, summary, payload)
  values (me, p_kind, left(p_app_version, 20), left(p_device, 64), size, left(p_checksum, 64), p_summary, p_payload)
  returning id into new_id;

  with ranked as (
    select id, created_at, row_number() over (order by created_at desc) as rn
      from public.cloud_backups where user_id = me
  ), gone as (
    delete from public.cloud_backups b using ranked r
     where b.id = r.id and r.rn > 3
       and (r.created_at < now() - interval '15 days' or r.rn > 40)
    returning 1
  ) select count(*) into pruned from gone;

  return jsonb_build_object('ok', true, 'id', new_id, 'pruned', pruned);
end $$;

create or replace function public.backup_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'created_at', created_at, 'kind', kind,
            'app_version', app_version, 'device_id', device_id, 'size_bytes', size_bytes, 'summary', summary)
            order by created_at desc) from public.cloud_backups where user_id = me), '[]'::jsonb);
end $$;

create or replace function public.backup_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); r public.cloud_backups;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into r from public.cloud_backups where id = p_id and user_id = me;
  if not found then raise exception 'backup not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', r.id, 'created_at', r.created_at, 'kind', r.kind, 'checksum', r.checksum, 'payload', r.payload);
end $$;

-- ---------------------------------------------------------------------
-- 5. PYQ CATALOGUE
-- Public and read-only for everyone. The PDFs themselves are in Google
-- Drive (see docs/CLOUD-SETUP.md); this table only lists them. Papers are
-- added with tools/pyq-admin.mjs, which uses the service_role key on YOUR
-- computer, never in the app.
-- ---------------------------------------------------------------------
create table if not exists public.pyq_papers (
  id            uuid primary key default gen_random_uuid(),
  exam          text not null check (length(exam) between 1 and 60),
  subject       text check (length(subject) <= 60),
  year          int  not null check (year between 1950 and 2100),
  session       text check (length(session) <= 60),
  paper_type    text not null default 'Question paper' check (length(paper_type) <= 40),
  title         text not null check (length(title) between 1 and 160),
  language      text check (length(language) <= 30),
  drive_file_id text not null unique check (drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  size_bytes    bigint check (size_bytes >= 0),
  pages         int check (pages >= 0),
  published     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists pyq_papers_browse on public.pyq_papers (exam, year desc, subject);
alter table public.pyq_papers enable row level security;
drop policy if exists "pyq: anyone reads published" on public.pyq_papers;
create policy "pyq: anyone reads published" on public.pyq_papers
  for select to anon, authenticated using (published);
revoke insert, update, delete on public.pyq_papers from anon, authenticated;
grant select on public.pyq_papers to anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. FUNCTION PERMISSIONS
-- ---------------------------------------------------------------------
revoke execute on function public.apex_handle_new_user() from public, anon, authenticated;
revoke execute on function public.apex_random_player_id() from public, anon, authenticated;
revoke execute on function public.login_email_for_username(text, text) from public;
revoke execute on function public.username_available(text) from public;
revoke execute on function public.my_profile() from public;
revoke execute on function public.change_username(text) from public;
revoke execute on function public.sync_push(jsonb, text) from public;
revoke execute on function public.sync_pull(bigint, int) from public;
revoke execute on function public.backup_create(jsonb, text, text, text, text, jsonb) from public;
revoke execute on function public.backup_list() from public;
revoke execute on function public.backup_get(uuid) from public;

grant execute on function public.login_email_for_username(text, text) to anon, authenticated;
grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.my_profile() to authenticated;
grant execute on function public.change_username(text) to authenticated;
grant execute on function public.sync_push(jsonb, text) to authenticated;
grant execute on function public.sync_pull(bigint, int) to authenticated;
grant execute on function public.backup_create(jsonb, text, text, text, text, jsonb) to authenticated;
grant execute on function public.backup_list() to authenticated;
grant execute on function public.backup_get(uuid) to authenticated;
grant select on public.profiles, public.sync_records, public.cloud_backups to authenticated;

-- =====================================================================
-- 5.7 — PYQ LIBRARY FROM A GOOGLE DRIVE FOLDER
--
-- Every device reads the shared Drive folder itself (it is public: "Anyone
-- with the link can view"), so new, changed and deleted files appear without
-- any command. The server keeps only what must be shared and protected:
--   apex_settings   public settings, such as the PYQ folder (admin writes)
--   apex_admins     who may change them (you add yourself once, below)
--   pyq_overrides   corrections to a paper's details, by Drive file id
-- Nothing here touches player data. Safe to run again.
--
-- Make yourself the admin (once, with your own username):
--   insert into public.apex_admins (user_id)
--   select user_id from public.profiles where username = 'YOUR_USERNAME'
--   on conflict do nothing;
-- =====================================================================
create table if not exists public.apex_admins (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.apex_admins enable row level security;
revoke all on public.apex_admins from anon, authenticated;

create table if not exists public.apex_settings (
  key        text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  value      text not null check (length(value) <= 500),
  updated_at timestamptz not null default now()
);
alter table public.apex_settings enable row level security;
drop policy if exists "settings: anyone reads" on public.apex_settings;
create policy "settings: anyone reads" on public.apex_settings for select to anon, authenticated using (true);
revoke insert, update, delete on public.apex_settings from anon, authenticated;
grant select on public.apex_settings to anon, authenticated;

create table if not exists public.pyq_overrides (
  drive_file_id text primary key check (drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  exam          text check (length(exam) <= 60),
  year          int  check (year between 1950 and 2100),
  subject       text check (length(subject) <= 60),
  topic         text check (length(topic) <= 80),
  title         text check (length(title) <= 160),
  hidden        boolean not null default false,
  updated_at    timestamptz not null default now()
);
alter table public.pyq_overrides enable row level security;
drop policy if exists "pyq overrides: anyone reads" on public.pyq_overrides;
create policy "pyq overrides: anyone reads" on public.pyq_overrides for select to anon, authenticated using (true);
revoke insert, update, delete on public.pyq_overrides from anon, authenticated;
grant select on public.pyq_overrides to anon, authenticated;

create or replace function public.apex_is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.apex_admins where user_id = auth.uid())
$$;

-- Saves a public setting. Only the PYQ folder is accepted, as a Drive folder id.
create or replace function public.apex_set_setting(p_key text, p_value text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.apex_is_admin() then return jsonb_build_object('ok', false, 'reason', 'not_admin'); end if;
  if p_key <> 'pyq_folder_id' then return jsonb_build_object('ok', false, 'reason', 'unknown_setting'); end if;
  if coalesce(p_value, '') !~ '^[A-Za-z0-9_-]{10,200}$' then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  insert into public.apex_settings (key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- Corrects a paper's details (or hides it). Empty values clear a correction,
-- so the detail read from the folder is used again.
create or replace function public.pyq_set_override(p_file text, p_exam text, p_year int, p_subject text,
                                                   p_topic text, p_title text, p_hidden boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.apex_is_admin() then return jsonb_build_object('ok', false, 'reason', 'not_admin'); end if;
  if coalesce(p_file, '') !~ '^[A-Za-z0-9_-]{10,200}$' then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if p_year is not null and p_year not between 1950 and 2100 then return jsonb_build_object('ok', false, 'reason', 'invalid_year'); end if;
  insert into public.pyq_overrides (drive_file_id, exam, year, subject, topic, title, hidden)
  values (p_file, nullif(btrim(p_exam), ''), p_year, nullif(btrim(p_subject), ''), nullif(btrim(p_topic), ''),
          nullif(btrim(p_title), ''), coalesce(p_hidden, false))
  on conflict (drive_file_id) do update set exam = excluded.exam, year = excluded.year, subject = excluded.subject,
    topic = excluded.topic, title = excluded.title, hidden = excluded.hidden, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public.apex_is_admin() from public;
revoke execute on function public.apex_set_setting(text, text) from public;
revoke execute on function public.pyq_set_override(text, text, int, text, text, text, boolean) from public;
grant execute on function public.apex_is_admin() to anon, authenticated;
grant execute on function public.apex_set_setting(text, text) to authenticated;
grant execute on function public.pyq_set_override(text, text, int, text, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
