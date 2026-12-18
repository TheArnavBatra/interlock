-- Names for uploaded photos ("Your photos"), saved to the account so they follow
-- you to every device. Each person's photo names are unique, ignoring case and
-- spaces at the ends. The name is the puzzle's title for both players.
create table public.photos (
  puzzle_id text primary key,  -- 'upload:<public url>', as in rooms.puzzle_id
  owner uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);
create unique index photos_owner_name_key on public.photos (owner, lower(btrim(name)));
alter table public.photos enable row level security;

-- Your own photos, plus the name of any photo used in a room you're in.
create policy "see own photos and photos in your rooms" on public.photos
  for select to authenticated
  using (owner = auth.uid() or exists (
    select 1 from public.rooms r join public.room_players p on p.room_id = r.id
    where r.puzzle_id = photos.puzzle_id and p.user_id = auth.uid()));

create policy "add own photos" on public.photos
  for insert to authenticated with check (owner = auth.uid());

create policy "delete own photos" on public.photos
  for delete to authenticated using (owner = auth.uid());

grant select, insert, delete on public.photos to authenticated;
