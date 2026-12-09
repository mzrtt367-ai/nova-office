-- Nova Office - the two-way bridge between the office chat and Nova's agent.
-- Run this after supabase/schema.sql. Safe to run again.

-- 1. inbox: what he types in the office chat, one row per message.
create table if not exists public.bridge_inbox (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  username    text not null,
  text        text not null check (length(text) between 1 and 8000),
  created_at  timestamptz not null default now(),
  handled     boolean not null default false
);
create index if not exists bridge_inbox_created_idx on public.bridge_inbox (created_at desc);
create index if not exists bridge_inbox_user_idx on public.bridge_inbox (user_id);

-- 2. outbox: Nova's replies, one row per reply, addressed to a username.
create table if not exists public.bridge_outbox (
  id           uuid primary key default gen_random_uuid(),
  username     text not null,
  text         text not null check (length(text) between 1 and 20000),
  in_reply_to  uuid references public.bridge_inbox (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists bridge_outbox_user_idx on public.bridge_outbox (username, created_at desc);

alter table public.bridge_inbox  enable row level security;
alter table public.bridge_outbox enable row level security;

-- 3. Inbox policies. A user may write only a row that is theirs: their own id and their own
--    username, taken from the profiles table rather than from whatever the page sends.
drop policy if exists "bridge inbox insert own"  on public.bridge_inbox;
drop policy if exists "bridge inbox read own"    on public.bridge_inbox;
drop policy if exists "bridge inbox admin read"  on public.bridge_inbox;

create policy "bridge inbox insert own" on public.bridge_inbox
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and username = (select p.username from public.profiles p where p.id = auth.uid())
  );

create policy "bridge inbox read own" on public.bridge_inbox
  for select to authenticated
  using (user_id = auth.uid());

create policy "bridge inbox admin read" on public.bridge_inbox
  for select to authenticated
  using (public.is_admin());

-- 4. Outbox policies. A user reads only what is addressed to them, and nobody writes from the
--    page at all: only the admin, or the SQL editor / service role, can insert a reply.
drop policy if exists "bridge outbox read own"   on public.bridge_outbox;
drop policy if exists "bridge outbox admin read" on public.bridge_outbox;
drop policy if exists "bridge outbox admin insert" on public.bridge_outbox;

create policy "bridge outbox read own" on public.bridge_outbox
  for select to authenticated
  using (username = (select p.username from public.profiles p where p.id = auth.uid()));

create policy "bridge outbox admin read" on public.bridge_outbox
  for select to authenticated
  using (public.is_admin());

create policy "bridge outbox admin insert" on public.bridge_outbox
  for insert to authenticated
  with check (public.is_admin());

-- 5. Table privileges for the signed-in role.
grant select, insert on public.bridge_inbox  to authenticated;
grant select, insert on public.bridge_outbox to authenticated;

-- Check it: these should both return zero rows for a normal user, and all rows for the admin.
-- select count(*) from public.bridge_inbox;
-- select count(*) from public.bridge_outbox;
