-- The Daily: one 24-piece puzzle a day (UTC), the same for everyone, played alone
-- or with someone. Each player earns at most one result per edition; the database
-- decides the edition, the deadline and who earned it.

-- ---------------------------------------------------------------------------
-- Clock. Edition 1 is the launch day; keep the date in step with DAILY_LAUNCH in
-- src/lib/daily.ts (a test checks). Tests move the clock with the
-- interlock.test_now setting, which clients can't set: PostgREST runs no SQL.
-- ---------------------------------------------------------------------------
create function public.daily_now() returns timestamptz
language sql stable as $$
  select coalesce(nullif(current_setting('interlock.test_now', true), '')::timestamptz, now())
$$;

create function public.daily_edition(at timestamptz) returns int
language sql immutable as $$
  select ((at at time zone 'UTC')::date - date '2026-12-19') + 1
$$;

-- The room seed for an edition: everyone gets the same cut and the same start.
-- Same bits as dailyRoomSeed() in src/lib/daily.ts.
create function public.daily_room_seed(e int) returns int
language sql immutable as $$
  select (case when v >= 2147483648 then v - 4294967296 else v end)::int
  from (select ((e::bigint * 2654435761) % 4294967296) # 24301 as v) s
$$;

-- Today's edition and when it ends, by the server's clock.
create function public.daily_today()
returns table (edition int, server_now timestamptz, reset_at timestamptz)
language sql stable as $$
  select public.daily_edition(public.daily_now()),
         public.daily_now(),
         ((public.daily_now() at time zone 'UTC')::date + 1)::timestamp at time zone 'UTC'
$$;

-- ---------------------------------------------------------------------------
-- Rooms: a Daily room records its edition, and its picture and grid are fixed.
-- ---------------------------------------------------------------------------
alter table public.rooms
  add column daily_edition int check (daily_edition >= 1),
  add constraint rooms_daily_shape check (
    daily_edition is null
    or (puzzle_id = 'daily:' || daily_edition and cols = 6 and rows = 4 and not rotation)
  );

-- Players change room settings directly (the "host changes settings" policy), so
-- the trigger keeps what they mustn't change: progress (status and finish times,
-- only through start_room and finish_room), a Daily room's edition, picture and
-- grid, and Daily pictures that aren't out yet. Functions run as their owner, so
-- only direct writes from the app (role authenticated or anon) are checked.
create function public.guard_room() returns trigger
language plpgsql as $$
declare
  direct boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'UPDATE' then
    if new.daily_edition is distinct from old.daily_edition then raise exception 'daily_fixed'; end if;
    if new.daily_edition is not null
       and (new.puzzle_id, new.cols, new.rows, new.seed, new.rotation)
           is distinct from (old.puzzle_id, old.cols, old.rows, old.seed, old.rotation) then
      raise exception 'daily_fixed';
    end if;
    if direct and (new.status, new.started_at, new.finished_at, new.last_piece_by)
                  is distinct from (old.status, old.started_at, old.finished_at, old.last_piece_by) then
      raise exception 'not_allowed';
    end if;
  elsif direct and new.daily_edition is not null then
    raise exception 'daily_fixed'; -- only start_daily makes Daily rooms
  end if;
  -- Practice with an earlier Daily picture is fine; a future one would spoil it.
  if new.daily_edition is null and new.puzzle_id like 'daily:%'
     and (tg_op = 'INSERT' or new.puzzle_id is distinct from old.puzzle_id) then
    if new.puzzle_id !~ '^daily:[1-9][0-9]{0,6}$'
       or substr(new.puzzle_id, 7)::int > public.daily_edition(public.daily_now()) then
      raise exception 'daily_not_out';
    end if;
  end if;
  return new;
end $$;

create trigger rooms_guard
  before insert or update on public.rooms
  for each row execute function public.guard_room();

-- ---------------------------------------------------------------------------
-- Results: one per player per edition. Kept when the room is deleted. Players read
-- their own; only finish_room writes them.
-- ---------------------------------------------------------------------------
create table public.daily_results (
  user_id uuid not null references auth.users on delete cascade,
  edition int not null check (edition >= 1),
  room_id uuid references public.rooms on delete set null,
  mode text not null check (mode in ('solo', 'together')),
  placed int not null check (placed between 1 and 24),  -- pieces this player placed
  seconds int not null check (seconds >= 0),
  hints int not null default 0 check (hints between 0 and 999),
  finished_at timestamptz not null,
  primary key (user_id, edition)
);
alter table public.daily_results enable row level security;
create policy "read own results" on public.daily_results for select using (user_id = auth.uid());
grant select on public.daily_results to authenticated;

-- Each player's main Daily room for an edition, so starting twice (two tabs, two
-- taps) resumes the same one. Not readable by clients.
create table public.daily_attempts (
  user_id uuid not null references auth.users on delete cascade,
  edition int not null,
  room_id uuid references public.rooms on delete set null,
  primary key (user_id, edition)
);
alter table public.daily_attempts enable row level security;

-- Start today's Daily, or return the one you already started today.
-- p_together: a two-seat room the host can start alone; otherwise a private one.
create function public.start_daily(p_together boolean, p_name text) returns public.rooms
language plpgsql security definer set search_path = public as $$
declare
  alphabet constant text := 'ACDEFGHJKMNPQRTWXY3479';
  e int := daily_edition(daily_now());
  new_code text;
  existing uuid;
  r rooms;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if e < 1 then raise exception 'daily_not_out'; end if;
  -- Two starts at once queue here: the second waits for the first, then sees its room.
  insert into daily_attempts (user_id, edition) values (auth.uid(), e) on conflict do nothing;
  select room_id into existing from daily_attempts where user_id = auth.uid() and edition = e for update;
  if existing is not null then
    select * into r from rooms where id = existing;
    if found then return r; end if;
  end if;
  loop
    select string_agg(substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1), '')
      into new_code from generate_series(1, 6);
    exit when not exists (select 1 from rooms where code = new_code);
  end loop;
  insert into rooms (code, puzzle_id, cols, rows, rotation, edges_first, seed, host_id, capacity, daily_edition, guide_mode)
  values (new_code, 'daily:' || e, 6, 4, false, true, daily_room_seed(e), auth.uid(),
          case when p_together then 2 else 1 end, e, 'off')
  returning * into r;
  insert into room_players (room_id, user_id, display_name, color)
  values (r.id, auth.uid(), coalesce(nullif(trim(p_name), ''), 'Player'), 'me');
  update daily_attempts set room_id = r.id where user_id = auth.uid() and edition = e;
  return r;
end $$;

-- Finish as before, then credit today's Daily: every member who placed at least one
-- piece and has no result for the edition yet, if all 24 pieces are placed and the
-- room finished before that edition ended. Safe to call twice, and from both players
-- at once: results are keyed on (player, edition).
drop function public.finish_room(uuid, int);
create function public.finish_room(p_room uuid, p_best_streak int default 0, p_hints int default 0)
returns public.rooms
language plpgsql security definer set search_path = public as $$
declare
  r rooms;
begin
  if not public.is_member(p_room) then raise exception 'not_a_member'; end if;
  perform 1 from rooms where id = p_room for update; -- both players finishing take turns
  update room_players set best_streak = greatest(best_streak, coalesce(p_best_streak, 0))
  where room_id = p_room and user_id = auth.uid();
  if exists (select 1 from pieces where room_id = p_room and not placed)
     or not exists (select 1 from pieces where room_id = p_room) then
    select * into r from rooms where id = p_room;
    return r;
  end if;
  update room_players rp set placed_count = (
    select count(*) from pieces p where p.room_id = p_room and p.placed_by = rp.user_id
  ) where rp.room_id = p_room;
  update rooms set status = 'finished', finished_at = coalesce(finished_at, daily_now()),
    last_piece_by = (select placed_by from pieces where room_id = p_room
                     order by placed_at desc nulls last limit 1)
  where id = p_room
  returning * into r;

  if r.daily_edition is not null
     and daily_edition(r.finished_at) = r.daily_edition
     and (select count(*) from pieces where room_id = p_room) = 24
     and (select count(*) from pieces where room_id = p_room and placed and idx between 0 and 23) = 24 then
    insert into daily_results as d (user_id, edition, room_id, mode, placed, seconds, hints, finished_at)
    select rp.user_id, r.daily_edition, r.id,
      case when (select count(distinct placed_by) from pieces
                 where room_id = p_room and placed_by is not null) > 1 then 'together' else 'solo' end,
      rp.placed_count,
      greatest(0, extract(epoch from r.finished_at - coalesce(r.started_at, r.created_at)))::int,
      case when rp.user_id = auth.uid() then least(greatest(coalesce(p_hints, 0), 0), 999) else 0 end,
      r.finished_at
    from room_players rp
    where rp.room_id = p_room and rp.placed_count > 0
    on conflict (user_id, edition) do update
      set hints = greatest(d.hints, excluded.hints)
      where d.room_id = excluded.room_id;  -- a player's own hint count, sent by their finish
  end if;
  return r;
end $$;

-- My puzzles also says which rooms are Daily rooms.
drop function public.my_rooms();
create function public.my_rooms()
returns table (
  room_id uuid,
  code text,
  puzzle_id text,
  status text,
  total int,
  done int,
  is_host boolean,
  partner_id uuid,
  partner_name text,
  last_played timestamptz,
  finished_at timestamptz,
  capacity int,
  daily_edition int
)
language sql stable security definer set search_path = public as $$
  select
    r.id,
    r.code,
    r.puzzle_id,
    r.status,
    r.cols * r.rows,
    (select count(*)::int from pieces p where p.room_id = r.id and p.placed),
    r.host_id = auth.uid(),
    (select o.user_id from room_players o where o.room_id = r.id and o.user_id <> auth.uid() limit 1),
    (select o.display_name from room_players o where o.room_id = r.id and o.user_id <> auth.uid() limit 1),
    greatest(r.created_at, r.started_at, r.finished_at, me.joined_at,
             (select max(p.updated_at) from pieces p where p.room_id = r.id)),
    r.finished_at,
    r.capacity,
    r.daily_edition
  from room_players me
  join rooms r on r.id = me.room_id
  where me.user_id = auth.uid()
  order by 10 desc
  limit 100;
$$;

revoke all on function public.daily_room_seed(int), public.guard_room() from public;
grant execute on function
  public.daily_today(),
  public.start_daily(boolean, text),
  public.finish_room(uuid, int, int),
  public.my_rooms()
to authenticated;
