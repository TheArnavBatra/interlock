-- "My puzzles": every room you're in, newest activity first, in one call.
-- last_played is the latest of: room created, started, finished, you joined, or any piece moved.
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
  finished_at timestamptz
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
    r.finished_at
  from room_players me
  join rooms r on r.id = me.room_id
  where me.user_id = auth.uid()
  order by 10 desc
  limit 100;
$$;

grant execute on function public.my_rooms() to authenticated;
