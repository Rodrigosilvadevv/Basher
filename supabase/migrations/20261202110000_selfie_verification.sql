-- =====================================================================
--  Basher · Selo de verificado por selfie
--  A pessoa tira uma selfie fazendo um gesto pedido pelo app; a equipe
--  confere no painel (/admin) com as fotos do perfil e aprova.
--  Rode DEPOIS de 20261202100000_admin_panel.sql.
-- =====================================================================

alter table public.profiles add column if not exists verified_at timestamptz;
-- (o usuário não consegue se auto-verificar: verified_at não está na lista de colunas editáveis)

create table if not exists public.verification_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  selfie_path text not null,
  gesture     text not null,
  status      text not null default 'pending' check (status in ('pending','approved','rejected')),
  reason      text not null default '',
  created_at  timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null
);
create unique index if not exists verification_one_pending on public.verification_requests (user_id) where status = 'pending';
alter table public.verification_requests enable row level security;
drop policy if exists "verif: dono" on public.verification_requests;
create policy "verif: dono" on public.verification_requests for select to authenticated using (user_id = auth.uid());
grant select on public.verification_requests to authenticated;
revoke insert, update, delete on public.verification_requests from authenticated;
grant all on public.verification_requests to service_role;

-- Selfies ficam num bucket PRIVADO: só o dono e os administradores veem
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('verifications', 'verifications', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "basher: selfie upload" on storage.objects;
create policy "basher: selfie upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'verifications' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "basher: selfie leitura" on storage.objects;
create policy "basher: selfie leitura" on storage.objects for select to authenticated
  using (bucket_id = 'verifications' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_app_admin()));

-- Usuário: estado da verificação
create or replace function public.my_verification()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'verified', p.verified_at is not null,
    'verified_at', p.verified_at,
    'status', (select r.status from public.verification_requests r where r.user_id = p.id order by r.created_at desc limit 1),
    'reason', (select r.reason from public.verification_requests r where r.user_id = p.id order by r.created_at desc limit 1)
  ) from public.profiles p where p.id = auth.uid()
$$;

create or replace function public.verification_submit(p_path text, p_gesture text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'AUTH_REQUIRED'; end if;
  if split_part(coalesce(p_path, ''), '/', 1) <> me::text then raise exception 'INVALID'; end if;
  if (select avatar_url from public.profiles where id = me) is null then raise exception 'PHOTO_REQUIRED'; end if;
  if (select count(*) from public.verification_requests where user_id = me and created_at > now() - interval '1 day') >= 5 then
    raise exception 'RATE_LIMIT';
  end if;
  update public.verification_requests set status = 'rejected', reason = 'Substituída por nova selfie', reviewed_at = now()
   where user_id = me and status = 'pending';
  insert into public.verification_requests (user_id, selfie_path, gesture) values (me, p_path, left(coalesce(p_gesture, ''), 80));
  return jsonb_build_object('ok', true, 'notify', coalesce((select jsonb_agg(user_id) from public.app_admins), '[]'));
end $$;

-- Quais destes perfis são verificados (para o selo nas listas)
create or replace function public.verified_ids(p_ids uuid[])
returns setof uuid language sql stable security definer set search_path = '' as $$
  select id from public.profiles where id = any(p_ids) and verified_at is not null and suspended_at is null
$$;

-- Admin
create or replace function public.admin_verifications(p_status text default 'pending')
returns table (id uuid, user_id uuid, display_name text, avatar_url text, selfie_path text, gesture text,
               status text, reason text, created_at timestamptz, photos jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  return query
  select r.id, r.user_id, p.display_name, p.avatar_url, r.selfie_path, r.gesture, r.status, r.reason, r.created_at,
         coalesce((select jsonb_agg(ph.url order by ph.sort) from public.photos ph where ph.user_id = p.id), '[]')
    from public.verification_requests r join public.profiles p on p.id = r.user_id
   where p_status = 'all' or r.status = p_status
   order by r.created_at asc limit 200;
end $$;

create or replace function public.admin_verify(p_request uuid, p_approve boolean, p_reason text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  perform public.admin_guard();
  update public.verification_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         reason = coalesce(p_reason, ''), reviewed_at = now(), reviewed_by = auth.uid()
   where id = p_request returning user_id into v_user;
  if v_user is null then raise exception 'NOT_FOUND'; end if;
  update public.profiles set verified_at = case when p_approve then now() else null end where id = v_user;
  insert into public.admin_actions (admin_id, target_id, action, note)
  values (auth.uid(), v_user, case when p_approve then 'verify' else 'verify_reject' end, coalesce(p_reason, ''));
end $$;

create or replace function public.admin_unverify(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  update public.profiles set verified_at = null where id = p_user;
  insert into public.admin_actions (admin_id, target_id, action) values (auth.uid(), p_user, 'unverify');
end $$;

-- painel: contador de verificações pendentes
create or replace function public.admin_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  return jsonb_build_object(
    'open_reports', (select count(*) from public.reports where status in ('open','reviewing')),
    'underage_open', (select count(*) from public.reports where status in ('open','reviewing') and reason = 'underage'),
    'suspended', (select count(*) from public.profiles where suspended_at is not null),
    'users', (select count(*) from public.profiles where onboarded),
    'new_today', (select count(*) from public.profiles where created_at > now() - interval '24 hours'),
    'active_today', (select count(*) from public.profiles where last_active > now() - interval '24 hours'),
    'pro', (select count(*) from public.entitlements where pro_until > now()),
    'support_open', (select count(*) from public.support_tickets where status = 'open'),
    'support_unread', (select count(*) from public.support_tickets where status = 'open' and unread_admin),
    'verif_pending', (select count(*) from public.verification_requests where status = 'pending'),
    'verified', (select count(*) from public.profiles where verified_at is not null)
  );
end $$;

grant execute on function public.my_verification(), public.verification_submit(text, text), public.verified_ids(uuid[]),
  public.admin_verifications(text), public.admin_verify(uuid, boolean, text), public.admin_unverify(uuid) to authenticated;
