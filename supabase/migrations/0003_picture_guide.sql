-- The picture guide (faint copy of the art on the board) is shared by both players.
alter table public.rooms add column picture_guide boolean not null default true;

-- Either player may turn it on or off; other room settings stay host-only.
create function public.set_guide(p_room uuid, p_on boolean) returns void
language sql security definer set search_path = public as $$
  update rooms set picture_guide = p_on where id = p_room and public.is_member(p_room);
$$;

grant execute on function public.set_guide(uuid, boolean) to authenticated;
