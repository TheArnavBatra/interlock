-- 0016: AI artwork for the Daily, made ahead of time by a server job.
--
-- Each edition gets one row in daily_puzzles, planned up to seven days ahead and
-- filled by the daily cron job (api/cron/daily-art.ts) with a stored picture. An
-- edition is locked at 00:00 UTC on its day: if its picture was ready by then it
-- is used forever; otherwise the app draws the procedural picture for that number,
-- the same for everyone. Players never see rows, prompts or pictures of future
-- editions. Only the server (service role) plans, reserves and fills jobs.
--
-- Needs 0015 (daily_now, daily_edition).

create table public.daily_puzzles (
  edition     int primary key check (edition >= 1),
  status      text not null default 'pending' check (status in ('pending', 'generating', 'ready', 'failed')),
  source      text not null default 'ai' check (source in ('ai', 'upload')),
  theme       jsonb not null,
  prompt      text not null check (length(prompt) between 1 and 2048),
  title       text not null check (length(title) between 1 and 80),
  clue        text not null check (length(clue) between 1 and 140),
  seed        int not null,
  art_path    text,
  art_hash    text,
  width       int,
  height      int,
  model       text,
  attempts    int not null default 0 check (attempts >= 0),
  last_error  text,
  lease_owner text,
  lease_until timestamptz,
  created_at  timestamptz not null default public.daily_now(),
  updated_at  timestamptz not null default public.daily_now(),
  ready_at    timestamptz,
  constraint daily_puzzles_ready check (status <> 'ready' or (art_path is not null and art_hash is not null and width > 0 and height > 0))
);
-- One stored picture per edition, and never the same file twice.
create unique index daily_puzzles_art_path on public.daily_puzzles (art_path) where art_path is not null;

-- Every reservation and outcome, for the daily call cap and for looking back.
create table public.daily_art_log (
  id      bigint generated always as identity primary key,
  edition int not null,
  at      timestamptz not null default public.daily_now(),
  event   text not null check (event in ('reserved', 'ready', 'failed', 'rejected', 'replaced')),
  detail  text
);
create index daily_art_log_at on public.daily_art_log (at);

-- No player reads or writes these tables; the server's service role bypasses RLS.
alter table public.daily_puzzles enable row level security;
alter table public.daily_art_log enable row level security;
revoke all on public.daily_puzzles, public.daily_art_log from anon, authenticated;

-- The planning window: tomorrow to a week ahead (editions 1–7 before launch).
create function public.daily_art_window()
returns table (first_edition int, last_edition int)
language sql stable as $$
  select greatest(1, public.daily_edition(public.daily_now()) + 1),
         greatest(1, public.daily_edition(public.daily_now()) + 1) + 6
$$;

-- An edition that is out never changes, and none can be planned for today or the past.
create function public.daily_puzzles_guard() returns trigger
language plpgsql as $$
declare
  cur int := public.daily_edition(public.daily_now());
begin
  if tg_op = 'INSERT' then
    if new.edition <= cur then raise exception 'daily_published'; end if;
    return new;
  end if;
  if old.edition <= cur then raise exception 'daily_published'; end if;
  if tg_op = 'UPDATE' then
    if new.edition <> old.edition then raise exception 'daily_published'; end if;
    new.updated_at := public.daily_now();
    return new;
  end if;
  return old;
end $$;
create trigger daily_puzzles_guard before insert or update or delete on public.daily_puzzles
  for each row execute function public.daily_puzzles_guard();

-- Plan editions in the window that have no row yet. p_rows: [{edition, theme, prompt, title, clue, seed}].
create function public.plan_daily_puzzles(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  w record;
  n int;
begin
  select * into w from public.daily_art_window();
  insert into public.daily_puzzles (edition, theme, prompt, title, clue, seed)
  select (r->>'edition')::int, r->'theme', r->>'prompt', r->>'title', r->>'clue', (r->>'seed')::int
  from jsonb_array_elements(p_rows) r
  where (r->>'edition')::int between w.first_edition and w.last_edition
  on conflict (edition) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Take the next edition that needs a picture, for one worker, for p_lease_seconds.
-- Returns nothing when the window is full, every job is taken or out of attempts,
-- or today's call cap (counted across every run) is used up.
create function public.reserve_daily_job(p_owner text, p_max_attempts int default 4, p_daily_cap int default 12, p_lease_seconds int default 300)
returns setof public.daily_puzzles
language plpgsql security definer set search_path = public as $$
declare
  w record;
  r public.daily_puzzles;
  used int;
  today date := (public.daily_now() at time zone 'UTC')::date;
begin
  select * into w from public.daily_art_window();
  -- One reservation at a time, so two runs can't both slip under the cap.
  perform pg_advisory_xact_lock(hashtext('interlock_daily_art'));
  -- A job that died after its last attempt stays on the procedural picture.
  update public.daily_puzzles set status = 'failed', lease_owner = null, lease_until = null,
         last_error = coalesce(last_error, 'interrupted')
   where status = 'generating' and lease_until < public.daily_now() and attempts >= p_max_attempts
     and edition between w.first_edition and w.last_edition;
  select count(*) into used from public.daily_art_log
   where event = 'reserved' and (at at time zone 'UTC')::date = today;
  if used >= p_daily_cap then return; end if;
  select * into r from public.daily_puzzles
   where edition between w.first_edition and w.last_edition
     and attempts < p_max_attempts
     and (status in ('pending', 'failed') or (status = 'generating' and lease_until < public.daily_now()))
   order by edition
   limit 1
   for update skip locked;
  if not found then return; end if;
  update public.daily_puzzles
     set status = 'generating', attempts = attempts + 1, lease_owner = p_owner,
         lease_until = public.daily_now() + make_interval(secs => p_lease_seconds)
   where edition = r.edition
   returning * into r;
  insert into public.daily_art_log (edition, event, detail) values (r.edition, 'reserved', p_owner);
  return next r;
end $$;

-- Finish a job with its stored picture. False if the job isn't this worker's any
-- more, or the edition came out meanwhile (then the picture is not used).
create function public.complete_daily_job(p_edition int, p_owner text, p_path text, p_hash text, p_width int, p_height int, p_model text)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.daily_puzzles
     set status = 'ready', art_path = p_path, art_hash = p_hash, width = p_width, height = p_height,
         model = p_model, lease_owner = null, lease_until = null, last_error = null, ready_at = public.daily_now()
   where edition = p_edition and status = 'generating' and lease_owner = p_owner
     and edition > public.daily_edition(public.daily_now());
  if not found then return false; end if;
  insert into public.daily_art_log (edition, event, detail) values (p_edition, 'ready', p_path);
  return true;
end $$;

-- Give a job back. p_refund for outages (rate limit, timeout, server or storage
-- error): the attempt doesn't count. Otherwise (a bad or repeated picture) it does.
create function public.fail_daily_job(p_edition int, p_owner text, p_error text, p_refund boolean default false)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.daily_puzzles
     set status = case when p_refund then 'pending' else 'failed' end,
         attempts = case when p_refund then greatest(attempts - 1, 0) else attempts end,
         last_error = left(p_error, 500), lease_owner = null, lease_until = null
   where edition = p_edition and status = 'generating' and lease_owner = p_owner
     and edition > public.daily_edition(public.daily_now());
  if not found then return false; end if;
  insert into public.daily_art_log (edition, event, detail)
  values (p_edition, case when p_refund then 'failed' else 'rejected' end, left(p_error, 500));
  return true;
end $$;

-- Preview and replace (npm run daily:admin): start an edition that isn't out yet
-- over with a new plan. Returns the old picture's path, to delete it.
create function public.redo_daily_puzzle(p_edition int, p_theme jsonb, p_prompt text, p_title text, p_clue text, p_seed int)
returns text
language plpgsql security definer set search_path = public as $$
declare
  old_path text;
begin
  select art_path into old_path from public.daily_puzzles where edition = p_edition for update;
  if not found then raise exception 'daily_not_planned'; end if;
  update public.daily_puzzles
     set status = 'pending', source = 'ai', theme = p_theme, prompt = p_prompt, title = p_title, clue = p_clue,
         seed = p_seed, art_path = null, art_hash = null, width = null, height = null, model = null,
         attempts = 0, last_error = null, lease_owner = null, lease_until = null, ready_at = null
   where edition = p_edition;
  insert into public.daily_art_log (edition, event, detail) values (p_edition, 'replaced', 'redo');
  return old_path;
end $$;

-- Use your own picture (already checked and stored) for an edition that isn't out yet.
create function public.set_daily_art(p_edition int, p_path text, p_hash text, p_width int, p_height int, p_title text, p_clue text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  old_path text;
begin
  select art_path into old_path from public.daily_puzzles where edition = p_edition for update;
  if not found then raise exception 'daily_not_planned'; end if;
  update public.daily_puzzles
     set status = 'ready', source = 'upload', art_path = p_path, art_hash = p_hash, width = p_width, height = p_height,
         title = coalesce(nullif(p_title, ''), title), clue = coalesce(nullif(p_clue, ''), clue),
         model = 'upload', last_error = null, lease_owner = null, lease_until = null, ready_at = public.daily_now()
   where edition = p_edition;
  insert into public.daily_art_log (edition, event, detail) values (p_edition, 'replaced', p_path);
  return old_path;
end $$;

-- What players get for an edition that is out: its stored picture ('art'), or
-- 'drawn' (the app draws the procedural picture for that number). Never a future one.
create function public.daily_puzzle(p_edition int)
returns table (edition int, kind text, title text, clue text, art_path text, width int, height int)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if p_edition is null or p_edition < 1 or p_edition > public.daily_edition(public.daily_now()) then
    raise exception 'daily_not_out';
  end if;
  return query
    select p_edition,
           case when p.status = 'ready' then 'art' else 'drawn' end,
           case when p.status = 'ready' then p.title end,
           case when p.status = 'ready' then p.clue end,
           case when p.status = 'ready' then p.art_path end,
           case when p.status = 'ready' then p.width end,
           case when p.status = 'ready' then p.height end
    from (select 1) one
    left join public.daily_puzzles p on p.edition = p_edition;
end $$;

-- The pictures live in their own private bucket, apart from players' photos.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('daily-art', 'daily-art', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- True when a stored file is the ready picture of an edition that is out.
create function public.daily_art_is_out(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.daily_puzzles p
    where p.art_path = p_name and p.status = 'ready'
      and p.edition <= public.daily_edition(public.daily_now())
  )
$$;

create policy "signed-in players read Daily art once it is out" on storage.objects
  for select to authenticated
  using (bucket_id = 'daily-art' and public.daily_art_is_out(name));

revoke all on function
  public.daily_art_window(), public.daily_puzzles_guard(), public.plan_daily_puzzles(jsonb),
  public.reserve_daily_job(text, int, int, int), public.complete_daily_job(int, text, text, text, int, int, text),
  public.fail_daily_job(int, text, text, boolean), public.redo_daily_puzzle(int, jsonb, text, text, text, int),
  public.set_daily_art(int, text, text, int, int, text, text), public.daily_puzzle(int), public.daily_art_is_out(text)
from public, anon, authenticated;

grant execute on function public.daily_puzzle(int), public.daily_art_is_out(text) to authenticated;
grant execute on function
  public.daily_art_window(), public.plan_daily_puzzles(jsonb), public.reserve_daily_job(text, int, int, int),
  public.complete_daily_job(int, text, text, text, int, int, text), public.fail_daily_job(int, text, text, boolean),
  public.redo_daily_puzzle(int, jsonb, text, text, text, int), public.set_daily_art(int, text, text, int, int, text, text),
  public.daily_puzzle(int), public.daily_art_is_out(text)
to service_role;
grant select, insert, update, delete on public.daily_puzzles, public.daily_art_log to service_role;
