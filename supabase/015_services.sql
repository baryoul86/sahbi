-- 🧑‍🔧 Sahbi Services (annunci di servizi tra persone) + profilo d'iscrizione (privato / professionista).
-- Da eseguire una volta nel SQL Editor di Supabase. Il server usa la chiave di servizio;
-- l'RLS protegge comunque i dati (ognuno legge solo i propri, gli annunci attivi sono pubblici).

-- Profilo d'iscrizione
create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  kind text not null check (kind in ('particulier', 'professionnel')),
  first_name text not null default '',
  last_name text not null default '',
  phone text not null default '',
  city text not null default '',
  country text not null default '',
  company text not null default '',
  activity text not null default '',
  company_id text not null default '',
  lang text not null default '',
  terms_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.user_profiles enable row level security;
drop policy if exists "user_profiles: il proprio" on public.user_profiles;
create policy "user_profiles: il proprio" on public.user_profiles for select using (auth.uid() = user_id);

-- Chi offre un servizio
create table if not exists public.service_providers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  category text not null,
  title text not null,
  description text not null default '',
  city text not null,
  country text not null default '',
  price text not null default '',
  whatsapp text not null default '',
  phone text not null default '',
  active boolean not null default true,
  hidden boolean not null default false,          -- nascosto dalla moderazione
  rating_avg numeric not null default 0,
  rating_count int not null default 0,
  trial_until timestamptz not null default (now() + interval '30 days'), -- 30 giorni di prova gratis
  paid_until timestamptz,                                                  -- poi 2 €/mese
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists service_providers_search on public.service_providers (category, lower(city)) where active and not hidden;
alter table public.service_providers enable row level security;
drop policy if exists "service_providers: annunci visibili" on public.service_providers;
create policy "service_providers: annunci visibili" on public.service_providers for select using ((active and not hidden) or auth.uid() = user_id);

-- Richieste ("cerco qualcuno che…")
create table if not exists public.service_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  city text not null,
  country text not null default '',
  description text not null,
  budget text not null default '',
  contact text not null default '',
  status text not null default 'open' check (status in ('open', 'closed')),
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists service_requests_open on public.service_requests (category, lower(city), created_at desc) where status = 'open' and not hidden;
alter table public.service_requests enable row level security;
drop policy if exists "service_requests: visibili" on public.service_requests;
create policy "service_requests: visibili" on public.service_requests for select using ((status = 'open' and not hidden) or auth.uid() = user_id);

-- Recensioni (una per persona e per professionista)
create table if not exists public.service_reviews (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.service_providers(user_id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  stars int not null check (stars between 1 and 5),
  comment text not null default '',
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  unique (provider_id, author_id)
);
alter table public.service_reviews enable row level security;
drop policy if exists "service_reviews: visibili" on public.service_reviews;
create policy "service_reviews: visibili" on public.service_reviews for select using (not hidden or auth.uid() = author_id);

-- Segnalazioni e blocchi (obbligatori per Apple: contenuti pubblicati dagli utenti)
create table if not exists public.service_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  target_type text not null check (target_type in ('provider', 'request', 'review')),
  target_id text not null,
  reason text not null default '',
  created_at timestamptz not null default now()
);
alter table public.service_reports enable row level security;

create table if not exists public.service_blocks (
  user_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked_id)
);
alter table public.service_blocks enable row level security;
drop policy if exists "service_blocks: i propri" on public.service_blocks;
create policy "service_blocks: i propri" on public.service_blocks for select using (auth.uid() = user_id);
