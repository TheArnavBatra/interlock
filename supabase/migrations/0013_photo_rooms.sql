-- A room can use an uploaded photo only if the player can already see it: it's
-- theirs, or they're in a room with it (a partner starting the rematch). Before
-- this, anyone who knew a photo's id could start a room with it, which let them
-- read the file and kept its owner from deleting it. Deleted photos can't start
-- new puzzles.
create function public.check_room_photo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.puzzle_id like 'upload:%'
     and (tg_op = 'INSERT' or new.puzzle_id is distinct from old.puzzle_id)
     and not exists (
       select 1 from photos ph
       where ph.puzzle_id = new.puzzle_id
         and ph.deleted_at is null
         and (ph.owner = auth.uid() or exists (
           select 1 from rooms r join room_players p on p.room_id = r.id
           where r.puzzle_id = ph.puzzle_id and p.user_id = auth.uid()))
     ) then
    raise exception 'photo_not_available';
  end if;
  return new;
end $$;

create trigger rooms_photo_check
  before insert or update of puzzle_id on public.rooms
  for each row execute function public.check_room_photo();

-- A photo's id points at its file, which must be in the uploader's own folder.
drop policy "add own photos" on public.photos;
create policy "add own photos" on public.photos
  for insert to authenticated
  with check (owner = auth.uid() and puzzle_id like 'upload:%/puzzle-images/' || auth.uid()::text || '/%');
