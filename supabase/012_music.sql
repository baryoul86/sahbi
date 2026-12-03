-- 🎵 Musica (ACE-Step via deAPI): brani creati dall'IA, contati AL MESE, salvati nella galleria privata.
-- Eseguire una volta nel SQL Editor di Supabase.

-- 1) Nuovo contatore "music" (al mese, come i video).
alter table public.usage drop constraint if exists usage_kind_check;
alter table public.usage add constraint usage_kind_check check (kind in ('chat', 'image', 'voice', 'tts', 'video', 'site', 'music'));

create or replace function public.use_music_credit(p_user uuid, p_limit integer)
returns integer
language plpgsql security definer set search_path = public as $$
declare c integer;
begin
  if p_limit <= 0 then return -1; end if;
  insert into public.usage (user_id, day, kind, count) values (p_user, public.sahbi_month(), 'music', 1)
  on conflict (user_id, day, kind) do update set count = public.usage.count + 1
  where public.usage.count < p_limit
  returning count into c;
  if c is null then return -1; end if;
  return p_limit - c;
end $$;

create or replace function public.refund_music_credit(p_user uuid)
returns void
language sql security definer set search_path = public as $$
  update public.usage set count = greatest(count - 1, 0)
  where user_id = p_user and day = public.sahbi_month() and kind = 'music';
$$;

create or replace function public.remaining_music_credit(p_user uuid, p_limit integer)
returns integer
language sql stable security definer set search_path = public as $$
  select greatest(p_limit - coalesce((select count from public.usage where user_id = p_user and day = public.sahbi_month() and kind = 'music'), 0), 0);
$$;

revoke all on function public.use_music_credit(uuid, integer) from public, anon, authenticated;
revoke all on function public.refund_music_credit(uuid) from public, anon, authenticated;
revoke all on function public.remaining_music_credit(uuid, integer) from public, anon, authenticated;
grant execute on function public.use_music_credit(uuid, integer) to service_role;
grant execute on function public.refund_music_credit(uuid) to service_role;
grant execute on function public.remaining_music_credit(uuid, integer) to service_role;

-- 2) La galleria accetta anche i brani (mp3).
alter table public.images drop constraint if exists images_kind_check;
alter table public.images add constraint images_kind_check check (kind in ('image', 'video', 'music'));
update storage.buckets
set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'audio/mpeg']
where id = 'images';
