-- The host can remove their partner from a room. The partner's pieces in hand are
-- let go, and the room leaves their list. The seat opens again, so anyone with the
-- code (the removed player too) can join.
create function public.remove_player(p_room uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from rooms where id = p_room and host_id = auth.uid()) then
    raise exception 'not_host';
  end if;
  if p_user = auth.uid() then raise exception 'cannot_remove_self'; end if;
  update pieces set held_by = null, held_at = null where room_id = p_room and held_by = p_user;
  delete from room_players where room_id = p_room and user_id = p_user;
end $$;

grant execute on function public.remove_player(uuid, uuid) to authenticated;
