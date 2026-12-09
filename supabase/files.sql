-- Nova Office - the files page.
--
-- One private bucket. Every file lives under <username>/... and only that signed-in
-- user can list or download their own folder. The page never hands out a public URL:
-- each download mints a signed URL that dies after two minutes.
--
-- Run this once in the Supabase SQL editor. It is safe to run again.

insert into storage.buckets (id, name, public, file_size_limit)
values ('office-files', 'office-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

-- the username behind the current session, used by the policies below
create or replace function public.office_username()
returns text
language sql
stable
security definer
set search_path = public
as $$ select username from public.profiles where id = auth.uid() $$;

revoke all on function public.office_username() from anon;
grant execute on function public.office_username() to authenticated;

drop policy if exists "office files: read own" on storage.objects;
create policy "office files: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'office-files' and (storage.foldername(name))[1] = public.office_username());

drop policy if exists "office files: write own" on storage.objects;
create policy "office files: write own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'office-files' and (storage.foldername(name))[1] = public.office_username());

drop policy if exists "office files: update own" on storage.objects;
create policy "office files: update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'office-files' and (storage.foldername(name))[1] = public.office_username());

drop policy if exists "office files: delete own" on storage.objects;
create policy "office files: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'office-files' and (storage.foldername(name))[1] = public.office_username());
