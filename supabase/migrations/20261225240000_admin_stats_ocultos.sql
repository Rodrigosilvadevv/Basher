-- Adiciona a contagem de perfis ocultos (incognito) ao resumo do admin,
-- usado no painel e no novo "Resumo da comunidade" da página Mim.
-- NÃO aplicar sem revisão.

create or replace function public.admin_stats()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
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
    'incognito', (select count(*) from public.profile_private pp join public.profiles p on p.id = pp.id where p.onboarded and pp.incognito),
    'support_open', (select count(*) from public.support_tickets where status = 'open'),
    'support_unread', (select count(*) from public.support_tickets where status = 'open' and unread_admin),
    'verif_pending', (select count(*) from public.verification_requests where status = 'pending'),
    'verified', (select count(*) from public.profiles where verified_at is not null)
  );
end $function$;
