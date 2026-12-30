-- Mango Marketing CRM: database setup. Safe to run more than once.
-- Run in its own Supabase project, before the page goes online.

create table if not exists public.crm_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name    text not null check (name in ('Nathan','Tanner'))
);

create table if not exists public.crm_docs (
  col        text not null check (col in ('deals','clients','tasks','services','notes','invoices','subscriptions','config')),
  id         text not null check (length(id) between 1 and 200),
  data       jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (col, id)
);

-- True only for someone signed in AND listed in crm_members.
create or replace function public.is_crm_member() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.crm_members where user_id = (select auth.uid())) $$;
revoke all on function public.is_crm_member() from public, anon;
grant execute on function public.is_crm_member() to authenticated;

alter table public.crm_members enable row level security;
alter table public.crm_docs    enable row level security;

-- Visitors who are not signed in get nothing. Members can't edit the member list.
revoke all on public.crm_members, public.crm_docs from anon, authenticated;
grant select on public.crm_members to authenticated;
grant select, insert, update, delete on public.crm_docs to authenticated;

drop policy if exists "own membership" on public.crm_members;
create policy "own membership" on public.crm_members for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "members only" on public.crm_docs;
create policy "members only" on public.crm_docs for all to authenticated
  using ((select public.is_crm_member())) with check ((select public.is_crm_member()));

-- Change some fields of a record without overwriting the others.
create or replace function public.crm_merge(p_col text, p_id text, p_patch jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare r jsonb;
begin
  update public.crm_docs set data = data || p_patch, updated_at = now()
   where col = p_col and id = p_id returning data into r;
  if r is null then raise exception 'That record no longer exists.'; end if;
  return r;
end $$;
revoke all on function public.crm_merge(text,text,jsonb) from public, anon;
grant execute on function public.crm_merge(text,text,jsonb) to authenticated;

-- Live updates between the two of you.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') and not exists (
    select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='crm_docs')
  then alter publication supabase_realtime add table public.crm_docs; end if;
end $$;
