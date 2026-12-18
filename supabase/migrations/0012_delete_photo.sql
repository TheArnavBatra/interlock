-- Deleting your own photos. A photo can't be deleted while a puzzle that isn't
-- finished uses it, so nobody's game loses its picture. A deleted photo keeps its
-- row (marked deleted_at) so finished puzzles still show its name; the app then
-- removes the file itself, and the name is free to use again.
alter table public.photos add column deleted_at timestamptz;

drop index public.photos_owner_name_key;
create unique index photos_owner_name_key on public.photos (owner, lower(btrim(name)))
  where deleted_at is null;

-- Marks the photo deleted and returns an empty list, or, if unfinished puzzles
-- still use it, changes nothing and returns their room codes (newest first).
create function public.delete_photo(p_puzzle text) returns text[]
language plpgsql security definer set search_path = public as $$
declare v_codes text[];
begin
  if not exists (select 1 from photos where puzzle_id = p_puzzle and owner = auth.uid()) then
    raise exception 'not_yours';
  end if;
  select array_agg(code order by created_at desc) into v_codes
    from rooms where puzzle_id = p_puzzle and status <> 'finished';
  if v_codes is not null then
    return v_codes;
  end if;
  update photos set deleted_at = coalesce(deleted_at, now()) where puzzle_id = p_puzzle;
  return '{}';
end $$;

grant execute on function public.delete_photo(text) to authenticated;
