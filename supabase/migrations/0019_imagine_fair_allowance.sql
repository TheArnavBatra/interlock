-- Imagine counts pictures, not tries (forward from 0017; 0017's rows stay valid).
--
-- Each player gets two *approved* pictures per UTC day: a picture counts once it
-- passes moderation and is stored as their preview (ready, saved, discarded or
-- expired). A refused description, a refused picture, an unusable picture and
-- any technical failure no longer use one.
--
-- Separately, every Cloudflare call made for a player (reserved or dispatched,
-- whatever happened next) counts toward a safety limit of five a day, so
-- refusals can't be retried without end. The shared budget, the Daily's reserve
-- and the rate limits from 0017 are unchanged.
--
-- Rejections are noted for the project's administrators only: when, at which
-- check, the moderation category, and the style. No description, picture, score,
-- player or address. Kept for 30 days.

alter table public.ai_settings
  add column requests_per_day int not null default 5 check (requests_per_day between 1 and 1000),
  add column rejection_days int not null default 30 check (rejection_days between 1 and 90);
comment on column public.ai_settings.attempts_per_day is 'Approved Imagine pictures per player per UTC day.';
comment on column public.ai_settings.requests_per_day is 'Cloudflare calls per player per UTC day, approved or not (safety limit).';

-- ---------------------------------------------------------------------------
-- The two counts. Both by the day the call was reserved, like 0017.
-- ---------------------------------------------------------------------------
create or replace function public.imagine_used(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from imagine_jobs
   where user_id = p_user and day = ai_today() and status in ('ready', 'saved', 'discarded', 'expired');
$$;

create function public.imagine_requests_used(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from imagine_jobs where user_id = p_user and charged and day = ai_today();
$$;

-- ---------------------------------------------------------------------------
-- Rejection notes (administrators only: the SQL editor or the service role).
-- ---------------------------------------------------------------------------
create table public.imagine_rejections (
  id bigint generated always as identity primary key,
  day date not null,
  stage text not null check (stage in ('prompt', 'image')),
  category text not null check (category ~ '^[a-z][a-z/_-]{0,39}$'),
  style text check (style is null or style in ('gouache', 'papercut', 'watercolour')),
  at timestamptz not null default daily_now()
);
create index imagine_rejections_at on public.imagine_rejections (at);
alter table public.imagine_rejections enable row level security;
revoke all on table public.imagine_rejections from public, anon, authenticated;
grant select on public.imagine_rejections to service_role;

-- One note. At most 5,000 a day, so a flood of refused requests can't grow the
-- table without bound.
create function public.imagine_note_rejection(p_stage text, p_category text, p_style text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from imagine_rejections where day = ai_today()) >= 5000 then return; end if;
  insert into imagine_rejections (day, stage, category, style) values (ai_today(), p_stage, p_category, p_style);
end $$;

-- ---------------------------------------------------------------------------
-- What the player sees, now with the safety limit too (new columns, so the
-- function is replaced).
-- ---------------------------------------------------------------------------
drop function public.imagine_status(uuid);
create function public.imagine_status(p_user uuid)
returns table (enabled boolean, paused boolean, used int, attempts int, reset_at timestamptz,
               saved int, saved_limit int, previews jsonb, working boolean, requests_used int, requests_limit int)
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
                   and w.status in ('checking', 'reserved', 'dispatched') and w.lease_until > daily_now()),
         imagine_requests_used(p_user), s.requests_per_day
    from ai_settings s;
$$;

-- ---------------------------------------------------------------------------
-- Admit: as 0017, plus the safety limit, checked before any outside call.
-- ---------------------------------------------------------------------------
create or replace function public.imagine_admit(p_user uuid, p_network text, p_key text, p_hash text, p_style text)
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
  if imagine_requests_used(p_user) >= s.requests_per_day then
    return query select null::uuid, null::text, 'request_limit'; return;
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

-- ---------------------------------------------------------------------------
-- Reserve: as 0017, plus the safety limit, in the same transaction that records
-- the call, so neither count can be passed by racing requests.
-- ---------------------------------------------------------------------------
create or replace function public.imagine_reserve(p_job uuid, p_owner text, p_lease_seconds int default 180) returns text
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
    -- Pictures still on their way count as approved here, so even a slow worker
    -- finishing late can't take a player past the day's pictures.
    when imagine_used(j.user_id) + (select count(*) from imagine_jobs w where w.user_id = j.user_id
           and w.day = ai_today() and w.status in ('reserved', 'dispatched')) >= s.attempts_per_day then 'no_attempts'
    when imagine_requests_used(j.user_id) >= s.requests_per_day then 'request_limit'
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

-- ---------------------------------------------------------------------------
-- Clean-up: as 0017, plus rejection notes past their retention.
-- ---------------------------------------------------------------------------
create or replace function public.imagine_cleanup(p_limit int default 50) returns setof text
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
      -- Never dispatched: give the call back.
      update imagine_jobs set status = 'refunded', charged = false, reason = 'timed_out', lease_until = null, updated_at = v_now where id = r.id;
      delete from ai_calls where kind = 'imagine' and ref = r.id::text;
    elsif r.status = 'dispatched' then
      -- Cloudflare may have been called: it counts toward the safety limit and is never resent.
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
  delete from imagine_rejections where at < v_now - make_interval(days => (select rejection_days from ai_settings));
end $$;

-- Server only, like the rest of Imagine.
revoke all on function public.imagine_requests_used(uuid), public.imagine_note_rejection(text, text, text),
  public.imagine_status(uuid), public.imagine_used(uuid), public.imagine_admit(uuid, text, text, text, text),
  public.imagine_reserve(uuid, text, int), public.imagine_cleanup(int)
from public, anon, authenticated;
grant execute on function public.imagine_requests_used(uuid), public.imagine_note_rejection(text, text, text),
  public.imagine_status(uuid), public.imagine_used(uuid), public.imagine_admit(uuid, text, text, text, text),
  public.imagine_reserve(uuid, text, int), public.imagine_cleanup(int)
to service_role;
