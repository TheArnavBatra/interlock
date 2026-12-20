-- A Daily locks when its day ends (midnight UTC), like other daily puzzles: an
-- unfinished Daily room from an earlier day can't be started or played any more.
-- Finished ones, their results and streaks are untouched, and the room can still be
-- left or deleted. Library rooms that reuse an earlier Daily picture (practice) are
-- ordinary rooms (daily_edition is null) and stay playable.

-- True for a Daily room whose day is over.
create function public.daily_over(p_room uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select r.daily_edition < public.daily_edition(public.daily_now())
    from rooms r where r.id = p_room
  ), false)
$$;

-- Pieces: no new pieces, moves, claims or releases in a Daily whose day is over.
create function public.guard_daily_pieces() returns trigger
language plpgsql as $$
begin
  if public.daily_over(new.room_id) then raise exception 'daily_over'; end if;
  return new;
end $$;

create trigger pieces_daily_lock
  before insert or update on public.pieces
  for each row execute function public.guard_daily_pieces();

-- Rooms: as in 0015, plus a Daily room from an earlier day can't be started.
create or replace function public.guard_room() returns trigger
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
    if new.daily_edition is not null and new.status = 'playing' and old.status is distinct from 'playing'
       and new.daily_edition < public.daily_edition(public.daily_now()) then
      raise exception 'daily_over';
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
