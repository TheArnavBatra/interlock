-- Two joins from the same player at once (two tabs, or a double-run in development)
-- could both pass the "already a member?" check; after the lock the second one saw
-- two players and said the room was full. Check membership again once locked.
create or replace function public.join_room(p_code text, p_name text) returns public.rooms
language plpgsql security definer set search_path = public as $$
declare
  r rooms;
  n int;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into r from rooms where code = upper(regexp_replace(p_code, '[\s-]', '', 'g'));
  if not found then raise exception 'room_not_found'; end if;
  perform 1 from rooms where id = r.id for update; -- serialize joins on this room
  if exists (select 1 from room_players where room_id = r.id and user_id = auth.uid()) then
    return r;
  end if;
  select count(*) into n from room_players where room_id = r.id;
  if n >= 2 then raise exception 'room_full'; end if;
  insert into room_players (room_id, user_id, display_name, color)
  values (r.id, auth.uid(), coalesce(nullif(trim(p_name), ''), 'Player'),
          case when exists (select 1 from room_players where room_id = r.id and color = 'me') then 'them' else 'me' end);
  return r;
end $$;
