-- One rematch per finished game. The first player to ask makes the new room and
-- records its code here; anyone who asks after (or at the same moment) gets that
-- same code, so both players end up in one room even across reloads.
alter table public.rooms add column rematch_code text;

-- Records p_code as the rematch unless one is already set, and returns the one that won.
create function public.claim_rematch(p_room uuid, p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text;
begin
  if not exists (select 1 from room_players where room_id = p_room and user_id = auth.uid()) then
    raise exception 'not_in_room';
  end if;
  update rooms set rematch_code = coalesce(rematch_code, p_code)
    where id = p_room
    returning rematch_code into v_code;
  return v_code;
end $$;

grant execute on function public.claim_rematch(uuid, text) to authenticated;
