-- Google review tool: tables. Safe to run more than once. Needs setup.sql first.
-- Every business starts in practice mode (live = false): texts and replies are written down, never sent.

create table if not exists public.review_businesses (
  id              uuid primary key default gen_random_uuid(),
  crm_client      text,                       -- id of the client in the CRM (crm_docs, col 'clients')
  name            text not null,
  owner_name      text not null,
  phone           text not null,              -- shown in replies to unhappy reviews
  owner_cell      text,                       -- gets a text when a customer writes back
  text_from       text unique,                -- the business's registered texting number, +15551234567
  review_page     text not null,              -- page on the business's own website that opens Google
  google_location text unique,                -- accounts/123/locations/456
  tz              text not null default 'America/Chicago',
  settings        jsonb not null default '{}' check (jsonb_typeof(settings) = 'object'), -- wording and timing changes
  job_key         uuid not null default gen_random_uuid(), -- lets the business's own software report a finished job
  live            boolean not null default false,
  created_at      timestamptz not null default now()
);

create table if not exists public.review_customers (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.review_businesses(id) on delete cascade,
  code        text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), -- in their link
  name        text not null check (length(name) between 1 and 100),
  phone       text not null check (phone ~ '^\+1\d{10}$'),
  job         text not null default '',
  consent     boolean not null default false, -- the customer said yes to texts
  consent_at  timestamptz,
  past        boolean not null default false, -- from the old customer list: asked once, no thank-you first
  done_at     timestamptz not null default now(), -- for a past customer, their turn in the slow send
  clicked_at  timestamptz,
  stopped_at  timestamptz,                    -- never delete a stopped customer: this is the do-not-text list
  waiting     boolean not null default false, -- wrote back, nobody has answered yet
  unique (business_id, phone)
);

create table if not exists public.review_messages (
  id          bigint generated always as identity primary key,
  customer_id uuid not null references public.review_customers(id) on delete cascade,
  kind        text not null check (kind in ('thanks','ask','remind','in')),
  body        text not null,
  status      text not null check (status in ('sending','sent','practice','failed','received')),
  error       text,
  provider_id text unique,
  at          timestamptz not null default now()
);
-- The guarantee that nobody gets the same text twice, even if two runs overlap.
create unique index if not exists review_messages_once on public.review_messages (customer_id, kind) where kind <> 'in';

create table if not exists public.review_replies (
  google_name text primary key,               -- accounts/../locations/../reviews/..
  business_id uuid not null references public.review_businesses(id) on delete cascade,
  reviewer    text not null default '',
  stars       int not null check (stars between 1 and 5),
  comment     text not null default '',
  reply       text not null default '',
  status      text not null check (status in ('waiting','scheduled','posting','posted','practice','failed')),
  reply_at    timestamptz,
  error       text,
  seen_at     timestamptz not null default now() -- Google lets us keep review text for 30 days
);

alter table public.review_businesses enable row level security;
alter table public.review_customers  enable row level security;
alter table public.review_messages   enable row level security;
alter table public.review_replies    enable row level security;
revoke all on public.review_businesses, public.review_customers, public.review_messages, public.review_replies from anon, authenticated;
grant select, insert, update on public.review_businesses, public.review_customers to authenticated;
grant select on public.review_messages to authenticated;
grant select, update on public.review_replies to authenticated;

do $$ declare t text; begin
  foreach t in array array['review_businesses','review_customers','review_messages','review_replies'] loop
    execute format('drop policy if exists "members only" on public.%I', t);
    execute format('create policy "members only" on public.%I for all to authenticated using ((select public.is_crm_member())) with check ((select public.is_crm_member()))', t);
  end loop;
end $$;
