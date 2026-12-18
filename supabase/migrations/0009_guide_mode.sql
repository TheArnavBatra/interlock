-- The picture guide gets a third choice: 'board' (faint picture on the board),
-- 'side' (the picture in a small card beside the pieces) or 'off'. Still shared
-- by both players. Replaces the on/off picture_guide column.
alter table public.rooms add column guide_mode text not null default 'board'
  check (guide_mode in ('board', 'side', 'off'));
update public.rooms set guide_mode = case when picture_guide then 'board' else 'off' end;

create function public.set_guide_mode(p_room uuid, p_mode text) returns void
language sql security definer set search_path = public as $$
  update rooms set guide_mode = p_mode where id = p_room and public.is_member(p_room);
$$;

grant execute on function public.set_guide_mode(uuid, text) to authenticated;
