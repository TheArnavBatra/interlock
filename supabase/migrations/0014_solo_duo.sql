-- Solo and Duo: how many seats a room has. 1 = a private Solo puzzle, 2 = Duo.
-- Existing rooms are Duo. The capacity is chosen when the room is made and never
-- changes; it is separate from how many players are in the room right now.
alter table public.rooms
  add column capacity int not null default 2 check (capacity in (1, 2));

create function public.keep_room_capacity() returns trigger
language plpgsql as $$
begin
  if new.capacity is distinct from old.capacity then raise exception 'capacity_fixed'; end if;
  return new;
end $$;

create trigger rooms_capacity_fixed
  before update of capacity on public.rooms
  for each row execute function public.keep_room_capacity();

-- create_room gains the seat count; callers that leave it out get a Duo room as before.
drop function public.create_room(text, int, int, boolean, boolean, text);
create function public.create_room(
  p_puzzle_id text, p_cols int, p_rows int, p_rotation boolean, p_edges_first boolean, p_name text,
  p_capacity int default 2
) returns public.rooms
language plpgsql security definer set search_path = public as $$
declare
  alphabet constant text := 'ACDEFGHJKMNPQRTWXY3479';
  new_code text;
  r rooms;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if p_capacity not in (1, 2) then raise exception 'bad_capacity'; end if;
  loop
    select string_agg(substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1), '')
      into new_code from generate_series(1, 6);
    exit when not exists (select 1 from rooms where code = new_code);
  end loop;
  insert into rooms (code, puzzle_id, cols, rows, rotation, edges_first, seed, host_id, capacity)
  values (new_code, p_puzzle_id, p_cols, p_rows, p_rotation, p_edges_first,
          floor(random() * 2147483647)::int, auth.uid(), p_capacity)
  returning * into r;
  insert into room_players (room_id, user_id, display_name, color)
  values (r.id, auth.uid(), coalesce(nullif(trim(p_name), ''), 'Player'), 'me');
  return r;
end $$;

-- Join by code: the room is locked first, then its capacity and players are read
-- fresh, so two people joining at once can't both take the last seat. A Solo room
-- says it's private rather than full.
create or replace function public.join_room(p_code text, p_name text) returns public.rooms
language plpgsql security definer set search_path = public as $$
declare
  r rooms;
  n int;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into r from rooms where code = upper(regexp_replace(p_code, '[\s-]', '', 'g')) for update;
  if not found then raise exception 'room_not_found'; end if;
  if exists (select 1 from room_players where room_id = r.id and user_id = auth.uid()) then
    return r;
  end if;
  if r.capacity = 1 then raise exception 'room_private'; end if;
  select count(*) into n from room_players where room_id = r.id;
  if n >= r.capacity then raise exception 'room_full'; end if;
  insert into room_players (room_id, user_id, display_name, color)
  values (r.id, auth.uid(), coalesce(nullif(trim(p_name), ''), 'Player'),
          case when exists (select 1 from room_players where room_id = r.id and color = 'me') then 'them' else 'me' end);
  return r;
end $$;

-- My puzzles also says how many seats each room has.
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
  capacity int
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
    r.capacity
  from room_players me
  join rooms r on r.id = me.room_id
  where me.user_id = auth.uid()
  order by 10 desc
  limit 100;
$$;

grant execute on function
  public.create_room(text, int, int, boolean, boolean, text, int),
  public.join_room(text, text),
  public.my_rooms()
to authenticated;
