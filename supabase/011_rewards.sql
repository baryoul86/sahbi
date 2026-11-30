-- 🎬 Video con ricompensa (AdMob): l'utente gratuito guarda 1 video = +5 domande, 2 video = +1 immagine.
-- Il premio lo dà SOLO il server, dopo la conferma firmata di Google (verifica lato server di AdMob).
-- Eseguire una volta nel SQL Editor di Supabase.

-- Il premio fa scendere il contatore di oggi anche sotto zero (= crediti in più): si toglie il vincolo "count >= 0".
alter table public.usage drop constraint if exists usage_count_check;

create table if not exists public.ad_rewards (
  transaction_id text primary key,              -- id unico di Google: lo stesso video non vale due volte
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('chat', 'image')),
  day date not null default public.sahbi_today(),
  granted boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ad_rewards_user_day on public.ad_rewards (user_id, day);
alter table public.ad_rewards enable row level security;   -- nessun accesso dal browser

-- Restituisce: quanti video restano oggi per quel tipo (>= 0), -1 = limite raggiunto, -2 = video già usato.
create or replace function public.grant_ad_reward(p_user uuid, p_kind text, p_amount integer, p_max_kind integer, p_max_total integer, p_tx text)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  n_kind integer; n_total integer;
begin
  if p_kind not in ('chat', 'image') or p_amount < 0 then return -1; end if;
  insert into public.ad_rewards (transaction_id, user_id, kind) values (p_tx, p_user, p_kind)
  on conflict (transaction_id) do nothing;
  if not found then return -2; end if;
  select count(*) filter (where kind = p_kind), count(*) into n_kind, n_total
  from public.ad_rewards where user_id = p_user and day = public.sahbi_today() and granted;
  if n_kind >= p_max_kind or n_total >= p_max_total then return -1; end if;
  -- Il premio: il contatore di oggi scende (anche sotto zero = crediti in più). p_amount = 0: video contato, premio al prossimo.
  if p_amount > 0 then
    insert into public.usage (user_id, day, kind, count) values (p_user, public.sahbi_today(), p_kind, -p_amount)
    on conflict (user_id, day, kind) do update set count = public.usage.count - p_amount;
  end if;
  update public.ad_rewards set granted = true where transaction_id = p_tx;
  return p_max_kind - n_kind - 1;
end $$;

-- Quanti video sono già stati premiati oggi.
create or replace function public.ad_rewards_today(p_user uuid)
returns table (kind text, n integer)
language sql stable security definer set search_path = public as $$
  select kind, count(*)::integer from public.ad_rewards
  where user_id = p_user and day = public.sahbi_today() and granted group by kind;
$$;

revoke all on function public.grant_ad_reward(uuid, text, integer, integer, integer, text) from public, anon, authenticated;
revoke all on function public.ad_rewards_today(uuid) from public, anon, authenticated;
grant execute on function public.grant_ad_reward(uuid, text, integer, integer, integer, text) to service_role;
grant execute on function public.ad_rewards_today(uuid) to service_role;
