-- Sahbi – collegamento Facebook / Instagram per l'Agent IA (pubblicazione dei post).
-- Le chiavi di Meta sono cifrate dal server; nessuno le legge dal browser (RLS attivo, nessuna policy).
create table if not exists public.social_accounts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('facebook','instagram')),
  account_id text not null,
  name text,
  token_enc text not null,
  created_at timestamptz not null default now(),
  unique (user_id, provider, account_id)
);
create table if not exists public.social_posts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  targets text[] not null,
  text text not null,
  image_path text,
  image_url text,
  run_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','done','error')),
  result text,
  created_at timestamptz not null default now()
);
create index if not exists social_posts_due on public.social_posts (status, run_at);
alter table public.social_accounts enable row level security;
alter table public.social_posts enable row level security;
