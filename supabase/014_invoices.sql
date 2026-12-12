-- 🧾 Fatture e preventivi (Agent IA business) + dati dell'attività dell'utente.
-- Da eseguire una volta nel SQL Editor di Supabase. Il server usa la chiave di servizio;
-- l'RLS impedisce comunque a un utente di leggere le fatture di un altro.

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('facture', 'devis')),
  number text not null,
  client jsonb not null default '{}'::jsonb,
  items jsonb not null default '[]'::jsonb,
  currency text not null default 'EUR',
  tax_rate numeric not null default 0,
  subtotal numeric not null default 0,
  tax numeric not null default 0,
  total numeric not null default 0,
  issue_date date not null default current_date,
  due_date date,
  status text not null default 'unpaid' check (status in ('unpaid', 'paid', 'cancelled')),
  paid_at timestamptz,
  seller jsonb not null default '{}'::jsonb,
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, number)
);
create index if not exists invoices_user_created on public.invoices (user_id, created_at desc);
alter table public.invoices enable row level security;
drop policy if exists "invoices: le proprie" on public.invoices;
create policy "invoices: le proprie" on public.invoices for select using (auth.uid() = user_id);

create table if not exists public.business_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.business_profiles enable row level security;
drop policy if exists "business_profiles: il proprio" on public.business_profiles;
create policy "business_profiles: il proprio" on public.business_profiles for select using (auth.uid() = user_id);
