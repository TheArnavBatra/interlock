-- Just enough of Supabase for the migrations to run in a plain Postgres (tests only).
create role anon nologin;
create role authenticated nologin;
-- The server's secret key (Vercel functions, scripts): skips row-level security.
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text);
-- The signed-in user, as Supabase reads it from the request's token.
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text, owner uuid);
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
alter table storage.objects enable row level security;
grant usage on schema auth, storage to anon, authenticated;
grant select, insert, delete on storage.objects to authenticated;
grant usage on schema public, storage to service_role;
grant select, insert, update, delete on storage.objects to service_role;
create publication supabase_realtime;
