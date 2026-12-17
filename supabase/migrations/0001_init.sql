-- Interlock schema (spec §7) plus profiles for accounts and history.
-- Run in the Supabase SQL editor, or with `supabase db push`.

-- ---------------------------------------------------------------------------
-- Profiles: one per signed-in user (anonymous users too). Upgrading an anonymous
-- user to email / Google keeps the same id, so their history carries over.
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Rooms, players and pieces (spec §7, plus a few columns the app needs).
-- ---------------------------------------------------------------------------
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null check (code ~ '^[ACDEFGHJKMNPQRTWXY3479]{6}$'),
  puzzle_id text not null,            -- gallery id, or 'upload:<storage path>'
  cols int not null check (cols between 2 and 40),
  rows int not null check (rows between 2 and 40),
  rotation boolean not null default false,
  edges_first boolean not null default true,
  seed int not null,                  -- drives tab directions and the scatter
  host_id uuid not null references auth.users,
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  started_at timestamptz,
  finished_at timestamptz,
  last_piece_by uuid,                 -- for "{Name} placed the last piece"
  created_at timestamptz default now()
);

create table public.room_players (
  room_id uuid references public.rooms on delete cascade,
  user_id uuid references auth.users,
  display_name text not null,
  color text not null check (color in ('me', 'them')), -- assigned by join order
  placed_count int not null default 0,                 -- recorded when the room finishes
  best_streak int not null default 0,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table public.pieces (
  room_id uuid references public.rooms on delete cascade,
  idx int not null,
  x real not null, y real not null,   -- normalized 0..1 of the table
  rot smallint not null default 0,
  group_id int,                       -- connected cluster
  placed boolean not null default false,
  placed_by uuid,
  placed_at timestamptz,              -- for the finish replay
  held_by uuid, held_at timestamptz,
  updated_by uuid,                    -- lets a client skip the echo of its own writes
  updated_at timestamptz not null default now(),
  primary key (room_id, idx)
);

create index room_players_user on public.room_players (user_id);

-- ---------------------------------------------------------------------------
-- Row-level security: members only (spec §7).
-- ---------------------------------------------------------------------------
create function public.is_member(rid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from room_players where room_id = rid and user_id = auth.uid());
$$;

alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.pieces enable row level security;

create policy "own profile" on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());

create policy "members read rooms" on public.rooms
  for select using (public.is_member(id));
create policy "host changes settings" on public.rooms
  for update using (host_id = auth.uid()) with check (host_id = auth.uid());

create policy "members read players" on public.room_players
  for select using (public.is_member(room_id));
create policy "players rename themselves" on public.room_players
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "members read pieces" on public.pieces
  for select using (public.is_member(room_id));
create policy "members add pieces" on public.pieces
  for insert with check (public.is_member(room_id));
create policy "members move pieces" on public.pieces
  for update using (public.is_member(room_id)) with check (public.is_member(room_id));

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

-- Create a room with a fresh code and join it as host.
create function public.create_room(
  p_puzzle_id text, p_cols int, p_rows int, p_rotation boolean, p_edges_first boolean, p_name text
) returns public.rooms
language plpgsql security definer set search_path = public as $$
declare
  alphabet constant text := 'ACDEFGHJKMNPQRTWXY3479';
  new_code text;
  r rooms;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  loop
    select string_agg(substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1), '')
      into new_code from generate_series(1, 6);
    exit when not exists (select 1 from rooms where code = new_code);
  end loop;
  insert into rooms (code, puzzle_id, cols, rows, rotation, edges_first, seed, host_id)
  values (new_code, p_puzzle_id, p_cols, p_rows, p_rotation, p_edges_first,
          floor(random() * 2147483647)::int, auth.uid())
  returning * into r;
  insert into room_players (room_id, user_id, display_name, color)
  values (r.id, auth.uid(), coalesce(nullif(trim(p_name), ''), 'Player'), 'me');
  return r;
end $$;

-- Join by code (spec §7): at most two players per room.
create function public.join_room(p_code text, p_name text) returns public.rooms
language plpgsql security definer set search_path = public as $$
declare
  r rooms;
  n int;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into r from rooms where code = upper(regexp_replace(p_code, '[\s-]', '', 'g'));
  if not found then raise exception 'room_not_found'; end if;
  if exists (select 1 from room_players where room_id = r.id and user_id = auth.uid()) then
    return r;
  end if;
  perform 1 from rooms where id = r.id for update; -- serialize joins on this room
  select count(*) into n from room_players where room_id = r.id;
  if n >= 2 then raise exception 'room_full'; end if;
  insert into room_players (room_id, user_id, display_name, color)
  values (r.id, auth.uid(), coalesce(nullif(trim(p_name), ''), 'Player'),
          case when n = 0 then 'me' else 'them' end);
  return r;
end $$;

-- Claim a piece (spec §7): the database decides who wins. No row = partner has it.
-- Stale holds (over 10 s) are released by the next claim.
create function public.claim_piece(p_room uuid, p_idx int) returns setof public.pieces
language sql security definer set search_path = public as $$
  update pieces set held_by = auth.uid(), held_at = now()
  where room_id = p_room and idx = p_idx and placed = false
    and public.is_member(p_room)
    and (held_by is null or held_by = auth.uid() or held_at < now() - interval '10 seconds')
  returning *;
$$;

create function public.release_piece(p_room uuid, p_idx int) returns void
language sql security definer set search_path = public as $$
  update pieces set held_by = null, held_at = null
  where room_id = p_room and idx = p_idx and held_by = auth.uid();
$$;

-- Host starts the puzzle.
create function public.start_room(p_room uuid) returns void
language sql security definer set search_path = public as $$
  update rooms set status = 'playing', started_at = coalesce(started_at, now())
  where id = p_room and host_id = auth.uid() and status = 'lobby';
$$;

-- Mark the room finished once every piece is placed, and record who placed what (spec §7).
create function public.finish_room(p_room uuid, p_best_streak int default 0) returns public.rooms
language plpgsql security definer set search_path = public as $$
declare
  r rooms;
begin
  if not public.is_member(p_room) then raise exception 'not_a_member'; end if;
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
  update rooms set status = 'finished', finished_at = coalesce(finished_at, now()),
    last_piece_by = (select placed_by from pieces where room_id = p_room
                     order by placed_at desc nulls last limit 1)
  where id = p_room
  returning * into r;
  return r;
end $$;

grant execute on function
  public.create_room(text, int, int, boolean, boolean, text),
  public.join_room(text, text),
  public.claim_piece(uuid, int),
  public.release_piece(uuid, int),
  public.start_room(uuid),
  public.finish_room(uuid, int)
to authenticated;

-- Table access for signed-in users (anonymous ones too); RLS above decides which rows.
grant usage on schema public to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, update on public.rooms to authenticated;
grant select, update on public.room_players to authenticated;
grant select, insert, update on public.pieces to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime (spec §7): rooms and pieces arrive through Postgres Changes.
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.rooms, public.pieces, public.room_players;
alter table public.pieces replica identity full;
