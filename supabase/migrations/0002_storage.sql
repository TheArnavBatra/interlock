-- Uploaded puzzle photos ("Your photos"). Public read so both players can load the art;
-- each signed-in user writes only inside their own folder: <user id>/<file>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('puzzle-images', 'puzzle-images', true, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "anyone reads puzzle images" on storage.objects
  for select using (bucket_id = 'puzzle-images');

create policy "users upload into their own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'puzzle-images' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "users delete their own uploads" on storage.objects
  for delete to authenticated
  using (bucket_id = 'puzzle-images' and (storage.foldername(name))[1] = auth.uid()::text);
