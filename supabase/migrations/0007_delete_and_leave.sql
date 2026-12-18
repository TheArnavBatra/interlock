-- Removing an in-progress puzzle from My puzzles.
-- The host deletes the room for both players (players and pieces go with it).
create function public.delete_room(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from rooms where id = p_room and host_id = auth.uid()) then
    raise exception 'not_host';
  end if;
  delete from rooms where id = p_room;
end $$;

-- The partner leaves: the room leaves their list, the seat opens, progress stays.
create function public.leave_room(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from rooms where id = p_room and host_id = auth.uid()) then
    raise exception 'host_cannot_leave';
  end if;
  update pieces set held_by = null, held_at = null where room_id = p_room and held_by = auth.uid();
  delete from room_players where room_id = p_room and user_id = auth.uid();
end $$;

grant execute on function public.delete_room(uuid), public.leave_room(uuid) to authenticated;
