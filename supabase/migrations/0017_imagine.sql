-- Imagine: a signed-in player describes a scene and gets a private picture to
-- play. Two attempts per account per UTC day, a shared budget of Cloudflare
-- calls that keeps a reserve for the Daily, rate limits, private previews that
-- expire, and saved pictures that become the player's own photos.
--
-- Everything here is used by the server (service role) only. Players never call
-- these functions: they go through /api/imagine, which verifies their session.
-- The original description is never stored, only a hash to recognise a retry.

-- ---------------------------------------------------------------------------
-- Settings: one row, changed by hand in the SQL editor (no redeploy). Setting
-- enabled = false stops new Imagine work at once; the server flag
-- IMAGINE_ENABLED must also be 'true'.
-- ---------------------------------------------------------------------------
create table public.ai_settings (
  id boolean primary key default true check (id),
  imagine_enabled boolean not null default true,
  -- Cloudflare's free allocation and how it is shared (estimates, in Neurons).
  provider_neurons int not null default 10000,
  uncertainty_neurons int not null default 2000,
  daily_reserve_neurons int not null default 3000,
  imagine_neurons int not null default 5000,
  imagine_calls int not null default 50,
  neurons_per_call int not null default 100 check (neurons_per_call >= 100),
  -- Per player.
  attempts_per_day int not null default 2,
  saved_per_player int not null default 10,
  -- Storage for Imagine pictures (previews and saved), and a preview's lifetime.
  storage_bytes bigint not null default 209715200,
  bytes_per_picture int not null default 400000,
  preview_hours int not null default 24,
  -- OpenAI moderation (free tier: 250 a minute, 5,000 a day). Descriptions may
  -- use the day's cap minus image_check_reserve, so started pictures can be checked.
  moderation_per_day int not null default 1500,
  moderation_per_minute int not null default 100,
  image_check_reserve int not null default 100,
  -- Before any moderation call.
  user_per_10min int not null default 6,
  user_per_day int not null default 20,
  network_per_hour int not null default 30,
  -- Set when Cloudflare answers 429: no calls until then.
  paused_until timestamptz
);
insert into public.ai_settings default values;
alter table public.ai_settings enable row level security;

-- The server's UTC day (movable in tests, like the Daily's clock).
create function public.ai_today() returns date
language sql stable as $$ select (public.daily_now() at time zone 'UTC')::date $$;

-- ---------------------------------------------------------------------------
-- The ledger: every physical Cloudflare call, Daily or Imagine, by UTC day.
-- The Daily's own job counters (daily_art_log) stay as they are; this counts
-- calls against the shared free allocation.
-- ---------------------------------------------------------------------------
create table public.ai_calls (
  id bigint generated always as identity primary key,
  day date not null,
  kind text not null check (kind in ('daily', 'imagine')),
  neurons int not null check (neurons > 0),
  ref text not null,
  at timestamptz not null default now()
);
create index ai_calls_day on public.ai_calls (day, kind);
alter table public.ai_calls enable row level security;

-- Takes the ledger lock and says whether one more call of `kind` fits today.
-- The Daily may use everything but the uncertainty margin; Imagine has its own
-- caps and never touches the Daily's unused reserve.
create function public.ai_call_fits(p_kind text) returns text
language plpgsql security definer set search_path = public as $$
declare
  s ai_settings;
  v_day date := ai_today();
  v_total int; v_daily int; v_imagine int; v_imagine_calls int;
  v_ceiling int;
begin
  perform pg_advisory_xact_lock(hashtext('interlock.ai_ledger'));
  select * into s from ai_settings;
  if s.paused_until is not null and s.paused_until > daily_now() then return 'paused'; end if;
  select coalesce(sum(neurons), 0),
         coalesce(sum(neurons) filter (where kind = 'daily'), 0),
         coalesce(sum(neurons) filter (where kind = 'imagine'), 0),
         count(*) filter (where kind = 'imagine')
    into v_total, v_daily, v_imagine, v_imagine_calls
    from ai_calls where day = v_day;
  v_ceiling := s.provider_neurons - s.uncertainty_neurons;
  if p_kind = 'daily' then
    return case when v_total + s.neurons_per_call <= v_ceiling then 'ok' else 'capacity' end;
  end if;
  if v_imagine_calls >= s.imagine_calls
     or v_imagine + s.neurons_per_call > s.imagine_neurons
     or v_total + s.neurons_per_call + greatest(0, s.daily_reserve_neurons - v_daily) > v_ceiling then
    return 'capacity';
  end if;
  return 'ok';
end $$;

-- One physical Daily call (the cron job, first fill, admin redo, or a retry).
create function public.ai_record_daily_call(p_ref text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if ai_call_fits('daily') <> 'ok' then return false; end if;
  insert into ai_calls (day, kind, neurons, ref)
    values (ai_today(), 'daily', (select neurons_per_call from ai_settings), p_ref);
  return true;
end $$;

-- Cloudflare said 429: nobody calls it until the pause ends.
create function public.ai_pause(p_seconds int) returns void
language sql security definer set search_path = public as $$
  update ai_settings set paused_until = greatest(coalesce(paused_until, daily_now()),
    daily_now() + make_interval(secs => least(greatest(p_seconds, 60), 86400)));
$$;

-- ---------------------------------------------------------------------------
-- Imagine jobs. One row per deliberate submission (the browser's idempotency
-- key). `charged` marks the rows that used one of the day's attempts.
--   checking   description being checked; no attempt used
--   blocked    description refused; no attempt used
--   abandoned  checking stopped (outage, timeout); no attempt used
--   denied     no capacity, attempts or space; no attempt used
--   reserved   attempt and capacity held, Cloudflare not called yet
--   refunded   gave the reservation back before calling Cloudflare
--   dispatched Cloudflare called: the attempt is used whatever happens next
--   ready      approved picture stored as a private preview
--   rejected   unusable or refused picture, or an error after the call
--   lost       the worker stopped after calling Cloudflare
--   saved      kept as one of the player's pictures
--   expired / discarded  preview gone; the attempt stays used
-- ---------------------------------------------------------------------------
create table public.imagine_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  idem_key text not null check (idem_key ~ '^[A-Za-z0-9_-]{16,64}$'),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  style text not null check (style in ('gouache', 'papercut', 'watercolour')),
  status text not null default 'checking' check (status in (
    'checking', 'blocked', 'abandoned', 'denied', 'reserved', 'refunded', 'dispatched',
    'ready', 'rejected', 'lost', 'saved', 'expired', 'discarded')),
  charged boolean not null default false,
  day date,
  owner text,
  lease_until timestamptz,
  reason text check (reason is null or reason ~ '^[a-z_]{1,40}$'),
  title text check (title is null or char_length(title) between 1 and 60),
  preview_path text unique,
  bytes int check (bytes is null or bytes between 1 and 5242880),
  width int, height int,
  puzzle_id text,
  created_at timestamptz not null default daily_now(),
  updated_at timestamptz not null default daily_now(),
  ready_at timestamptz,
  expires_at timestamptz,
  unique (user_id, idem_key),
  check (charged = (status in ('reserved', 'dispatched', 'ready', 'rejected', 'lost', 'saved', 'expired', 'discarded'))),
  check (not charged or day is not null),
  check (status <> 'ready' or (preview_path is not null and bytes is not null and expires_at is not null and title is not null))
);
create index imagine_jobs_user_day on public.imagine_jobs (user_id, day) where charged;
create index imagine_jobs_open on public.imagine_jobs (status) where status in ('checking', 'reserved', 'dispatched', 'ready', 'saved');
alter table public.imagine_jobs enable row level security;

-- Short-lived counters for rate limits; never raw addresses (the network key is
-- a keyed hash the server makes, valid for one day).
create table public.imagine_hits (
  bucket text not null check (char_length(bucket) <= 80),
  at timestamptz not null default daily_now()
);
create index imagine_hits_bucket on public.imagine_hits (bucket, at);
alter table public.imagine_hits enable row level security;

-- Saved pictures are photos (same rooms, privacy, delete), marked as imagined.
-- Players can only add uploads themselves; imagined ones come from the server.
alter table public.photos add column source text not null default 'upload' check (source in ('upload', 'imagined'));
drop policy "add own photos" on public.photos;
create policy "add own photos" on public.photos
  for insert to authenticated
  with check (owner = auth.uid() and source = 'upload'
    and puzzle_id like 'upload:%/puzzle-images/' || auth.uid()::text || '/%');

-- Previews: a private bucket; a player can read only their own folder. Only the
-- server writes to it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imagine-previews', 'imagine-previews', false, 5242880, array['image/jpeg']);
create policy "read own imagine previews" on storage.objects
  for select to authenticated
  using (bucket_id = 'imagine-previews' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function public.imagine_used(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from imagine_jobs where user_id = p_user and charged and day = ai_today();
$$;

-- Bytes held by Imagine: live previews, saved pictures still in use, and an
-- allowance for every picture on its way.
create function public.imagine_storage_used() returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case
      when j.status = 'ready' then j.bytes
      when j.status = 'saved' then j.bytes
      when j.status in ('reserved', 'dispatched') then s.bytes_per_picture
      else 0 end), 0)
    from imagine_jobs j cross join ai_settings s
   where j.status in ('ready', 'reserved', 'dispatched')
      or (j.status = 'saved' and exists (
            select 1 from photos p where p.puzzle_id = j.puzzle_id and p.deleted_at is null));
$$;

create function public.imagine_saved_count(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from photos where owner = p_user and source = 'imagined' and deleted_at is null;
$$;

-- What the player sees: attempts left (from the database), when they come back,
-- whether Imagine can take work now, previews still waiting, and whether a
-- picture is being made for them right now (after a reload, say).
create function public.imagine_status(p_user uuid)
returns table (enabled boolean, paused boolean, used int, attempts int, reset_at timestamptz,
               saved int, saved_limit int, previews jsonb, working boolean)
language sql stable security definer set search_path = public as $$
  select s.imagine_enabled,
         s.paused_until is not null and s.paused_until > daily_now(),
         imagine_used(p_user), s.attempts_per_day,
         (ai_today() + 1)::timestamp at time zone 'UTC',
         imagine_saved_count(p_user), s.saved_per_player,
         coalesce((select jsonb_agg(jsonb_build_object(
             'job', j.id, 'title', j.title, 'style', j.style, 'path', j.preview_path,
             'width', j.width, 'height', j.height, 'expiresAt', j.expires_at) order by j.ready_at desc)
           from imagine_jobs j
          where j.user_id = p_user and j.status = 'ready' and j.expires_at > daily_now()), '[]'::jsonb),
         exists (select 1 from imagine_jobs w where w.user_id = p_user
                   and w.status in ('checking', 'reserved', 'dispatched') and w.lease_until > daily_now())
    from ai_settings s;
$$;

-- ---------------------------------------------------------------------------
-- 1. Admit a submission, before any outside call. A repeat of the same key
-- returns the job as it is (no new work). Counts toward the rate limits even if
-- the description is refused later.
-- ---------------------------------------------------------------------------
create function public.imagine_admit(p_user uuid, p_network text, p_key text, p_hash text, p_style text)
returns table (job uuid, status text, code text)
language plpgsql security definer set search_path = public as $$
declare
  s ai_settings;
  j imagine_jobs;
  v_now timestamptz := daily_now();
begin
  perform pg_advisory_xact_lock(hashtext('interlock.imagine_user:' || p_user));
  select * into j from imagine_jobs where user_id = p_user and idem_key = p_key;
  if found then
    if j.request_hash <> p_hash or j.style <> p_style then
      return query select j.id, j.status, 'key_reused'; return;
    end if;
    return query select j.id, j.status, 'existing'; return;
  end if;

  select * into s from ai_settings;
  if not s.imagine_enabled then return query select null::uuid, null::text, 'disabled'; return; end if;
  if imagine_used(p_user) >= s.attempts_per_day then
    return query select null::uuid, null::text, 'no_attempts'; return;
  end if;
  if exists (select 1 from imagine_jobs x where x.user_id = p_user
               and x.status in ('checking', 'reserved', 'dispatched') and x.lease_until > v_now) then
    return query select null::uuid, null::text, 'in_progress'; return;
  end if;

  -- Rate limits (cheap, before any outside call).
  if (select count(*) from imagine_hits where bucket = 'u:' || p_user and at > v_now - interval '10 minutes') >= s.user_per_10min
     or (select count(*) from imagine_hits where bucket = 'u:' || p_user and at > v_now - interval '1 day') >= s.user_per_day then
    return query select null::uuid, null::text, 'slow_down'; return;
  end if;
  if p_network is not null and (select count(*) from imagine_hits where bucket = 'n:' || p_network and at > v_now - interval '1 hour') >= s.network_per_hour then
    return query select null::uuid, null::text, 'slow_down'; return;
  end if;
  perform pg_advisory_xact_lock(hashtext('interlock.moderation'));
  if (select count(*) from imagine_hits where bucket = 'm:' || ai_today() ) >= s.moderation_per_day - s.image_check_reserve
     or (select count(*) from imagine_hits where bucket = 'm:' || ai_today() and at > v_now - interval '1 minute') >= s.moderation_per_minute then
    return query select null::uuid, null::text, 'busy'; return;
  end if;

  insert into imagine_hits (bucket, at) values ('u:' || p_user, v_now), ('m:' || ai_today(), v_now);
  if p_network is not null then insert into imagine_hits (bucket, at) values ('n:' || p_network, v_now); end if;
  insert into imagine_jobs (user_id, idem_key, request_hash, style, status, lease_until)
    values (p_user, p_key, p_hash, p_style, 'checking', v_now + interval '2 minutes')
    returning * into j;
  return query select j.id, j.status, 'admitted';
end $$;

-- A moderation call for a finished picture: may use the reserve kept back from
-- descriptions, never more than the day's cap.
create function public.imagine_image_check() returns boolean
language plpgsql security definer set search_path = public as $$
declare s ai_settings;
begin
  perform pg_advisory_xact_lock(hashtext('interlock.moderation'));
  select * into s from ai_settings;
  if (select count(*) from imagine_hits where bucket = 'm:' || ai_today()) >= s.moderation_per_day then return false; end if;
  insert into imagine_hits (bucket, at) values ('m:' || ai_today(), daily_now());
  return true;
end $$;

-- 2a. The description was refused or couldn't be checked: no attempt used.
create function public.imagine_close_unchecked(p_job uuid, p_status text, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('blocked', 'abandoned') then raise exception 'bad_status'; end if;
  update imagine_jobs set status = p_status, reason = p_reason, lease_until = null, updated_at = daily_now()
   where id = p_job and status = 'checking';
  return found;
end $$;

-- 2b. The description passed: in one short transaction, hold one of the day's
-- attempts, a Cloudflare call within the shared budget, and storage space.
-- Returns 'ok' or why not (and then nothing is used).
create function public.imagine_reserve(p_job uuid, p_owner text, p_lease_seconds int default 180) returns text
language plpgsql security definer set search_path = public as $$
declare
  s ai_settings;
  j imagine_jobs;
  v_fit text;
  v_code text;
begin
  select * into j from imagine_jobs where id = p_job;
  if not found then return 'not_found'; end if;
  perform pg_advisory_xact_lock(hashtext('interlock.imagine_user:' || j.user_id));
  select * into j from imagine_jobs where id = p_job for update;
  if j.status <> 'checking' then return 'not_checking'; end if;
  select * into s from ai_settings;
  v_code := case
    when not s.imagine_enabled then 'disabled'
    when imagine_used(j.user_id) >= s.attempts_per_day then 'no_attempts'
    when imagine_saved_count(j.user_id) >= s.saved_per_player then 'saved_full'
    else null end;
  if v_code is null then
    v_fit := ai_call_fits('imagine');   -- takes the ledger lock
    if v_fit <> 'ok' then v_code := v_fit;
    elsif imagine_storage_used() + s.bytes_per_picture > s.storage_bytes then v_code := 'storage_full';
    end if;
  end if;
  if v_code is not null then
    update imagine_jobs set status = 'denied', reason = v_code, lease_until = null, updated_at = daily_now() where id = p_job;
    return v_code;
  end if;
  insert into ai_calls (day, kind, neurons, ref) values (ai_today(), 'imagine', s.neurons_per_call, p_job::text);
  update imagine_jobs set status = 'reserved', charged = true, day = ai_today(), owner = p_owner,
         lease_until = daily_now() + make_interval(secs => p_lease_seconds), updated_at = daily_now()
   where id = p_job;
  return 'ok';
end $$;

-- 3. Right before calling Cloudflare. Only the worker holding the reservation can.
create function public.imagine_dispatch(p_job uuid, p_owner text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update imagine_jobs set status = 'dispatched', updated_at = daily_now()
   where id = p_job and status = 'reserved' and owner = p_owner and lease_until > daily_now();
  return found;
end $$;

-- Gives a reservation back when Cloudflare was provably never called.
create function public.imagine_refund(p_job uuid, p_owner text, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update imagine_jobs set status = 'refunded', charged = false, reason = p_reason, lease_until = null, updated_at = daily_now()
   where id = p_job and status = 'reserved' and owner = p_owner;
  if not found then return false; end if;
  delete from ai_calls where kind = 'imagine' and ref = p_job::text;
  return true;
end $$;

-- 4a. An approved picture, stored as a private preview. Late or foreign results
-- (another worker, or the job was cleaned up) change nothing.
create function public.imagine_finish(p_job uuid, p_owner text, p_path text, p_bytes int, p_width int, p_height int, p_title text)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update imagine_jobs set status = 'ready', preview_path = p_path, bytes = p_bytes, width = p_width, height = p_height,
         title = p_title, ready_at = daily_now(),
         expires_at = daily_now() + make_interval(hours => (select preview_hours from ai_settings)),
         lease_until = null, updated_at = daily_now()
   where id = p_job and status = 'dispatched' and owner = p_owner;
  return found;
end $$;

-- 4b. Cloudflare was called but there is no picture to show: the attempt stays used.
create function public.imagine_fail(p_job uuid, p_owner text, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update imagine_jobs set status = 'rejected', reason = p_reason, lease_until = null, updated_at = daily_now()
   where id = p_job and status = 'dispatched' and owner = p_owner;
  return found;
end $$;

-- 5. Keep a preview as one of the player's pictures. The server has already
-- copied the file to `p_puzzle` (the player's own folder). Doing it twice
-- returns the same puzzle.
create function public.imagine_save(p_job uuid, p_user uuid, p_name text, p_puzzle text)
returns table (puzzle_id text, code text)
language plpgsql security definer set search_path = public as $$
declare j imagine_jobs; s ai_settings;
begin
  perform pg_advisory_xact_lock(hashtext('interlock.imagine_user:' || p_user));
  select * into j from imagine_jobs where id = p_job and user_id = p_user for update;
  if not found then return query select null::text, 'not_found'; return; end if;
  if j.status = 'saved' then return query select j.puzzle_id, 'ok'; return; end if;
  if j.status <> 'ready' or j.expires_at <= daily_now() then return query select null::text, 'expired'; return; end if;
  select * into s from ai_settings;
  if imagine_saved_count(p_user) >= s.saved_per_player then return query select null::text, 'saved_full'; return; end if;
  if p_puzzle not like 'upload:%/puzzle-images/' || p_user::text || '/imagined-' || p_job::text || '.jpg' then
    raise exception 'bad_puzzle_id';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 40 then return query select null::text, 'bad_name'; return; end if;
  if exists (select 1 from photos where owner = p_user and deleted_at is null and lower(btrim(name)) = lower(btrim(p_name))) then
    return query select null::text, 'name_taken'; return;
  end if;
  insert into photos (puzzle_id, owner, name, source) values (p_puzzle, p_user, btrim(p_name), 'imagined');
  update imagine_jobs set status = 'saved', puzzle_id = p_puzzle, updated_at = daily_now() where id = p_job;
  return query select p_puzzle, 'ok';
end $$;

-- The player doesn't want the preview: returns its file for the server to delete.
create function public.imagine_discard(p_job uuid, p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_path text;
begin
  select preview_path into v_path from imagine_jobs
   where id = p_job and user_id = p_user and status = 'ready' for update;
  if not found then return null; end if;
  update imagine_jobs set status = 'discarded', preview_path = null, updated_at = daily_now() where id = p_job;
  return v_path;
end $$;

-- Bounded tidy-up (the daily cron and each Imagine request): stale jobs, expired
-- previews, and previews already copied into saved pictures. Returns preview
-- files to delete. Saved pictures are never touched.
create function public.imagine_cleanup(p_limit int default 50) returns setof text
language plpgsql security definer set search_path = public as $$
declare r record; v_now timestamptz := daily_now();
begin
  for r in select id, status, preview_path from imagine_jobs
            where (status in ('checking', 'reserved', 'dispatched') and lease_until < v_now)
               or (status = 'ready' and expires_at <= v_now)
               or (status = 'saved' and preview_path is not null)
            order by updated_at limit greatest(1, least(p_limit, 500))
            for update skip locked loop
    if r.status = 'checking' then
      update imagine_jobs set status = 'abandoned', reason = 'timed_out', lease_until = null, updated_at = v_now where id = r.id;
    elsif r.status = 'reserved' then
      -- Never dispatched: give the attempt and the call back.
      update imagine_jobs set status = 'refunded', charged = false, reason = 'timed_out', lease_until = null, updated_at = v_now where id = r.id;
      delete from ai_calls where kind = 'imagine' and ref = r.id::text;
    elsif r.status = 'dispatched' then
      -- Cloudflare may have been called: the attempt stays used, never resent.
      update imagine_jobs set status = 'lost', reason = 'timed_out', lease_until = null, updated_at = v_now where id = r.id;
    elsif r.status = 'ready' then
      update imagine_jobs set status = 'expired', preview_path = null, updated_at = v_now where id = r.id;
      return next r.preview_path;
    else
      update imagine_jobs set preview_path = null, updated_at = v_now where id = r.id;
      return next r.preview_path;
    end if;
  end loop;
  delete from imagine_hits where at < v_now - interval '2 days';
end $$;

-- Only the server (service role) may call any of this.
revoke all on table public.ai_settings, public.ai_calls, public.imagine_jobs, public.imagine_hits from public, anon, authenticated;
grant select, update on public.ai_settings to service_role;
grant select on public.ai_calls, public.imagine_jobs to service_role;
do $$
declare f text;
begin
  foreach f in array array[
    'ai_call_fits(text)', 'ai_record_daily_call(text)', 'ai_pause(int)',
    'imagine_used(uuid)', 'imagine_storage_used()', 'imagine_saved_count(uuid)', 'imagine_status(uuid)',
    'imagine_admit(uuid, text, text, text, text)', 'imagine_image_check()', 'imagine_close_unchecked(uuid, text, text)',
    'imagine_reserve(uuid, text, int)', 'imagine_dispatch(uuid, text)', 'imagine_refund(uuid, text, text)',
    'imagine_finish(uuid, text, text, int, int, int, text)', 'imagine_fail(uuid, text, text)',
    'imagine_save(uuid, uuid, text, text)', 'imagine_discard(uuid, uuid)', 'imagine_cleanup(int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
