-- Claiming and releasing a piece now record who did it (updated_by), like a save.
-- Clients skip row changes they made themselves by that column. Claims and releases
-- left it as the last saver's (for untouched pieces, the host who made the room), so
-- the guest heard the echo of their own claim or release as if the partner had moved
-- the piece back, and their own move jumped back on their screen.
create or replace function public.claim_piece(p_room uuid, p_idx int) returns setof public.pieces
language sql security definer set search_path = public as $$
  update pieces set held_by = auth.uid(), held_at = now(), updated_by = auth.uid()
  where room_id = p_room and idx = p_idx and placed = false
    and public.is_member(p_room)
    and (held_by is null or held_by = auth.uid() or held_at < now() - interval '10 seconds')
  returning *;
$$;

create or replace function public.release_piece(p_room uuid, p_idx int) returns void
language sql security definer set search_path = public as $$
  update pieces set held_by = null, held_at = null, updated_by = auth.uid()
  where room_id = p_room and idx = p_idx and held_by = auth.uid();
$$;
