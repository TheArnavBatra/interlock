-- Uploaded photos become private. Before this, anyone with a photo's address could
-- open it. Now a photo can be read only by its owner and by players in a room that
-- uses it. The app downloads photos as the signed-in player. Puzzle ids keep the
-- old public address (upload:<url>); the part after /puzzle-images/ names the file.
update storage.buckets set public = false where id = 'puzzle-images';

drop policy if exists "anyone reads puzzle images" on storage.objects;

create policy "owners and room players read puzzle images" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'puzzle-images'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1 from public.rooms r
        join public.room_players p on p.room_id = r.id
        where p.user_id = auth.uid()
          and r.puzzle_id like 'upload:%/puzzle-images/' || storage.objects.name
      )
    )
  );
