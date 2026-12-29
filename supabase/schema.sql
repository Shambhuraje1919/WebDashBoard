-- FreeDive: run once in Supabase → SQL Editor → New query → Run.
-- One row per data document (schemes, products, udhaar, POs, profile, logins...) per shop.
create table if not exists public.fd_docs (
  shop       text        not null default 'default',
  name       text        not null,
  body       jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (shop, name)
);

-- Only the server (service key) may read or write. The browser never talks to Supabase directly.
alter table public.fd_docs enable row level security;
