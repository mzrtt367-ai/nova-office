-- Nova Office - accounts, roles and the admin panel.
-- Paste this whole file into Supabase -> SQL Editor -> New query -> Run, once, on a fresh project.
-- Then paste supabase/seed-accounts.sql the same way. Safe to run again.

create extension if not exists pgcrypto with schema extensions;

-- 1. profiles: one row per account. username is what people type to sign in; email is internal
--    (username@accounts.novaoffice.app) and never used for mail.
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null unique,
  email       text not null,
  role        text not null default 'user' check (role in ('user', 'admin')),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- 2. is_admin(): true only for the caller whose own row says admin.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin');
$$;

-- 3. Policies: a user reads only their own row. No sign-up policy exists, because nobody signs up.
drop policy if exists "profiles read own" on public.profiles;
create policy "profiles read own" on public.profiles
  for select to authenticated using (auth.uid() = id);

-- 4. A role or an active flag is never changed by the account holder. Only an admin, or the SQL
--    editor itself (no auth.uid()), can touch them.
create or replace function public.guard_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role or new.active is distinct from old.active then
      raise exception 'only an admin can change a role or switch an account off';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile();

-- 5. admin_users(): the admin panel's only data source. Refuses anyone but the admin.
create or replace function public.admin_users()
returns table (username text, role text, active boolean, created_at timestamptz,
               last_sign_in_at timestamptz, signed_in boolean)
language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'not authorised'; end if;
  return query
    select p.username, p.role, p.active, p.created_at, u.last_sign_in_at,
           (u.last_sign_in_at is not null)
    from public.profiles p join auth.users u on u.id = p.id
    order by (p.role = 'admin') desc, p.username;
end;
$$;
revoke all on function public.admin_users() from public, anon;
grant execute on function public.admin_users() to authenticated;

-- 6. admin_set_active(): switch an account off or on. A switched-off account cannot sign in at all,
--    because it is banned in GoTrue as well as flagged in profiles.
create or replace function public.admin_set_active(p_username text, p_active boolean)
returns void language plpgsql security definer set search_path = public, auth as $$
declare uid uuid;
begin
  if not public.is_admin() then raise exception 'not authorised'; end if;
  select id into uid from public.profiles where username = p_username;
  if uid is null then raise exception 'no such account: %', p_username; end if;
  update public.profiles set active = p_active where id = uid;
  update auth.users set banned_until = case when p_active then null else 'infinity'::timestamptz end
   where id = uid;
end;
$$;
revoke all on function public.admin_set_active(text, boolean) from public, anon;
grant execute on function public.admin_set_active(text, boolean) to authenticated;

-- 7. admin_set_password(): issues a brand new password and returns it once, for the admin to hand
--    over. No existing password can be read by anyone: only the hash is stored, and the only way
--    to change one is this function.
create or replace function public.admin_set_password(p_username text)
returns text language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  uid uuid;
  alphabet text := 'abcdefghjkmnpqrstuvwxyz23456789';
  pw text := '';
  i int;
begin
  if not public.is_admin() then raise exception 'not authorised'; end if;
  select id into uid from public.profiles where username = p_username;
  if uid is null then raise exception 'no such account: %', p_username; end if;
  for i in 1..12 loop
    pw := pw || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  update auth.users
     set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf')),
         updated_at = now()
   where id = uid;
  return pw;
end;
$$;
revoke all on function public.admin_set_password(text) from public, anon;
grant execute on function public.admin_set_password(text) to authenticated;

-- Check it: one row per account, mizo with role admin.
-- select username, role, active, created_at from public.profiles order by username;
