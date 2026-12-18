-- ⚡ Gettoni (jetons) di Sahbi: si comprano a pacchetti (pagamento unico) e servono per i video HD Kling e la musica.
-- Da eseguire una volta nel SQL Editor di Supabase. Solo il server (chiave di servizio) cambia il saldo.

create table if not exists public.jetons (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance integer not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);
alter table public.jetons enable row level security;
drop policy if exists "jetons: il proprio" on public.jetons;
create policy "jetons: il proprio" on public.jetons for select using (auth.uid() = user_id);

-- Ogni movimento (acquisto, spesa, rimborso). "ref" unico = lo stesso pagamento non si accredita mai due volte.
create table if not exists public.jeton_moves (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  delta integer not null,
  reason text not null,
  ref text unique,
  created_at timestamptz not null default now()
);
create index if not exists jeton_moves_user on public.jeton_moves (user_id, created_at desc);
alter table public.jeton_moves enable row level security;
drop policy if exists "jeton_moves: i propri" on public.jeton_moves;
create policy "jeton_moves: i propri" on public.jeton_moves for select using (auth.uid() = user_id);

-- Aggiunge gettoni (acquisto o rimborso). Restituisce il nuovo saldo, oppure -1 se "ref" era già stato usato.
create or replace function public.add_jetons(p_user uuid, p_n integer, p_reason text, p_ref text)
returns integer language plpgsql security definer set search_path = public as $$
declare b integer;
begin
  if p_n <= 0 then raise exception 'bad amount'; end if;
  begin
    insert into public.jeton_moves (user_id, delta, reason, ref) values (p_user, p_n, p_reason, p_ref);
  exception when unique_violation then return -1;
  end;
  insert into public.jetons (user_id, balance) values (p_user, p_n)
  on conflict (user_id) do update set balance = public.jetons.balance + p_n, updated_at = now()
  returning balance into b;
  return b;
end $$;

-- Spende gettoni. Restituisce il saldo rimasto, oppure -1 se non bastano (niente viene tolto).
create or replace function public.spend_jetons(p_user uuid, p_n integer, p_reason text, p_ref text)
returns integer language plpgsql security definer set search_path = public as $$
declare b integer;
begin
  if p_n <= 0 then raise exception 'bad amount'; end if;
  update public.jetons set balance = balance - p_n, updated_at = now()
  where user_id = p_user and balance >= p_n returning balance into b;
  if b is null then return -1; end if;
  insert into public.jeton_moves (user_id, delta, reason, ref) values (p_user, -p_n, p_reason, p_ref)
  on conflict (ref) do nothing;
  return b;
end $$;

revoke all on function public.add_jetons(uuid, integer, text, text) from public, anon, authenticated;
revoke all on function public.spend_jetons(uuid, integer, text, text) from public, anon, authenticated;
