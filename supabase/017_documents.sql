-- ✍️ Documenti e firme di Sahbi: CV, attestazioni, contratti, ricevute… scritti da Sahbi, firmati con il dito,
-- e se serve firmati anche da un'altra persona con un link. Da eseguire una volta nel SQL Editor di Supabase.

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null default 'libre',
  title text not null default '',
  blocks jsonb not null default '[]'::jsonb,
  owner_sig text,                -- firma del proprietario (immagine PNG in data URL, piccola)
  owner_signed_at timestamptz,
  sign_token uuid unique,        -- link per far firmare un'altra persona
  signer_name text,
  signer_sig text,
  signer_signed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists documents_user on public.documents (user_id, created_at desc);
alter table public.documents enable row level security;
drop policy if exists "documents: i propri" on public.documents;
create policy "documents: i propri" on public.documents for select using (auth.uid() = user_id);
