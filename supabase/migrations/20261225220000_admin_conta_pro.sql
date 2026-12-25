-- Admin do app conta como Pro (e expõe is_admin no status),
-- pra não ser barrado por paywall em recursos Pro. NÃO aplicar sem revisão.

create or replace function public.my_status()
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
    'is_pro', coalesce(e.pro_until > now(), false) or public.is_app_admin(),
    'is_admin', public.is_app_admin(),
    'pro_until', e.pro_until,
    'pro_source', case when e.pro_product_id = 'referral' then 'referral' else 'apple' end,
    'album_free_limit', (public.cfg('album_free_monthly'))::int,
    'album_used', (select count(*)::int from public.album_shares s where s.owner_id = auth.uid()
                     and s.created_at >= (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')),
    'album_credits', coalesce(e.album_credits, 0),
    'group_credits', coalesce(e.group_credits, 0),
    'pro_includes_groups', (public.cfg('pro_includes_groups'))::boolean,
    'age_verified', pp.age_verified_at is not null,
    'onboarded', p.onboarded,
    'suspended', p.suspended_at is not null,
    'can_redeem_referral', public.referral_window_open(p.id),
    'referral_deadline', (select u.created_at + make_interval(hours => (public.cfg('referral_window_hours'))::int) from auth.users u where u.id = p.id),
    'hide_read_receipts', coalesce(pp.hide_read_receipts, false)
  )
  from public.profiles p
  left join public.entitlements e on e.user_id = p.id
  left join public.profile_private pp on pp.id = p.id
  where p.id = auth.uid()
$function$;
