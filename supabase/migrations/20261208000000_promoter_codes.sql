-- Códigos de promotoras (ex.: ANA30) + relatório mensal no painel admin.
-- Rode uma vez no SQL Editor do Supabase.
create table if not exists public.promoters (
  code text primary key check (code ~ '^[A-Z0-9]{3,20}$'),
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.promoter_redemptions (
  redeemer_id uuid primary key references auth.users(id) on delete cascade,
  code text not null references public.promoters(code) on update cascade,
  created_at timestamptz not null default now()
);
-- conta da promotora (afiliada): recebe Pro e vê o próprio painel
alter table public.promoters add column if not exists user_id uuid unique references auth.users(id) on delete set null;
create index if not exists promoter_redemptions_code_idx on public.promoter_redemptions(code, created_at);
alter table public.promoters enable row level security;
alter table public.promoter_redemptions enable row level security;
revoke all on public.promoters, public.promoter_redemptions from anon, authenticated;
grant all on public.promoters, public.promoter_redemptions to service_role;

create or replace function public.referral_window_open(p_uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select u.created_at > now() - make_interval(hours => (public.cfg('referral_window_hours'))::int)
                     from auth.users u where u.id = p_uid), false)
     and not exists (select 1 from public.referral_redemptions r where r.redeemer_id = p_uid)
     and not exists (select 1 from public.promoter_redemptions r where r.redeemer_id = p_uid)
$$;
revoke execute on function public.referral_window_open(uuid) from public, anon;

create or replace function public.redeem_referral(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  v_raw text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_ref uuid; v_code text;
begin
  if me is null then raise exception 'AUTH_REQUIRED'; end if;
  if exists (select 1 from public.referral_redemptions where redeemer_id = me)
     or exists (select 1 from public.promoter_redemptions where redeemer_id = me) then raise exception 'REFERRAL_USED'; end if;
  if not public.referral_window_open(me) then raise exception 'REFERRAL_EXPIRED'; end if;
  if v_raw ~ '[A-Z]' then
    select code into v_code from public.promoters where code = v_raw and active;
    if v_code is null then raise exception 'REFERRAL_INVALID'; end if;
    insert into public.promoter_redemptions (redeemer_id, code) values (me, v_code);
  else
    select user_id into v_ref from public.referral_codes where code = v_raw;
    if v_ref is null or not public.is_pro(v_ref) then raise exception 'REFERRAL_INVALID'; end if;
    if v_ref = me then raise exception 'REFERRAL_SELF'; end if;
    insert into public.referral_redemptions (redeemer_id, referrer_id, code) values (me, v_ref, v_raw);
  end if;
  insert into public.entitlements (user_id) values (me) on conflict do nothing;
  update public.entitlements
     set pro_until = greatest(coalesce(pro_until, now()), now()) + make_interval(days => (public.cfg('referral_days'))::int),
         pro_product_id = coalesce(pro_product_id, 'referral'),
         updated_at = now()
   where user_id = me;
  return public.my_status();
end $$;
grant execute on function public.redeem_referral(text) to authenticated;

-- Data do 1º pagamento do Pro de cada pessoa (a comissão vale no mês em que ela paga)
create or replace function public.first_pro_payment(p_uid uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select min(coalesce(pu.purchased_at, pu.created_at)) from public.purchases pu
   where pu.user_id = p_uid and pu.kind = 'pro' and pu.revoked_at is null
$$;
revoke execute on function public.first_pro_payment(uuid) from public, anon, authenticated;

drop function if exists public.admin_promoter_save(text, text, boolean);
create or replace function public.admin_promoter_save(p_code text, p_name text, p_active boolean default true, p_email text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_uid uuid; v_old uuid;
begin
  perform public.admin_guard();
  if v !~ '[A-Z]' or length(v) < 3 or length(v) > 20 then raise exception 'CODE_INVALID'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'NAME_REQUIRED'; end if;
  select user_id into v_old from public.promoters where code = v;
  if coalesce(trim(p_email), '') <> '' then
    select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
    if v_uid is null then raise exception 'USER_NOT_FOUND'; end if;
  else
    v_uid := v_old;
  end if;
  insert into public.promoters (code, name, active, user_id) values (v, trim(p_name), coalesce(p_active, true), v_uid)
  on conflict (code) do update set name = excluded.name, active = excluded.active, user_id = excluded.user_id;
  -- conta trocada: tira o Pro de afiliada da conta antiga
  if v_old is not null and v_old is distinct from v_uid then
    update public.entitlements set pro_until = now(), updated_at = now() where user_id = v_old and pro_product_id = 'afiliado';
  end if;
  -- afiliada ativa ganha Pro enquanto o código estiver ativo; pausado, perde
  if v_uid is not null then
    if coalesce(p_active, true) then
      perform public.grant_entitlement(v_uid, 'pro', 1, now() + interval '100 years', 'afiliado', null, true);
    else
      update public.entitlements set pro_until = now(), updated_at = now() where user_id = v_uid and pro_product_id = 'afiliado';
    end if;
  end if;
  return (select to_jsonb(p) from public.promoters p where p.code = v);
end $$;

-- A própria promotora: seu código e números dos últimos 6 meses
create or replace function public.my_promoter()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p.code is null then null else jsonb_build_object(
    'code', p.code, 'name', p.name, 'active', p.active,
    'total', (select count(*) from public.promoter_redemptions r where r.code = p.code),
    'total_paid', (select count(*) from public.promoter_redemptions r where r.code = p.code
                    and public.first_pro_payment(r.redeemer_id) is not null),
    'months', (select jsonb_agg(jsonb_build_object(
        'month', to_char(m, 'YYYY-MM'),
        'indicados', (select count(*) from public.promoter_redemptions r where r.code = p.code
                       and r.created_at >= m and r.created_at < m + interval '1 month'),
        'pagaram', (select count(*) from public.promoter_redemptions r where r.code = p.code
                     and public.first_pro_payment(r.redeemer_id) >= m
                     and public.first_pro_payment(r.redeemer_id) < m + interval '1 month'),
        'pagos', coalesce((select jsonb_agg(jsonb_build_object(
                     'nome', coalesce(nullif(split_part(pr.display_name, ' ', 1), ''), 'Usuário'),
                     'pagou_em', public.first_pro_payment(r.redeemer_id)) order by public.first_pro_payment(r.redeemer_id))
                   from public.promoter_redemptions r left join public.profiles pr on pr.id = r.redeemer_id
                   where r.code = p.code
                     and public.first_pro_payment(r.redeemer_id) >= m
                     and public.first_pro_payment(r.redeemer_id) < m + interval '1 month'), '[]'::jsonb)
      ) order by m desc)
      from generate_series(date_trunc('month', now() at time zone 'America/Sao_Paulo') - interval '5 months',
                           date_trunc('month', now() at time zone 'America/Sao_Paulo'), interval '1 month') m)
  ) end
  from (select 1) d left join public.promoters p on p.user_id = auth.uid()
$$;
grant execute on function public.my_promoter() to authenticated;

create or replace function public.admin_promoter_report(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  return coalesce((
    select jsonb_agg(x order by x.pagaram desc, x.indicados desc, x.code)
    from (
      select p.code, p.name, p.active, (select u.email from auth.users u where u.id = p.user_id) as email,
        (select count(*) from public.promoter_redemptions r
          where r.code = p.code and r.created_at >= p_from and r.created_at < p_to)::int as indicados,
        (select count(*) from public.promoter_redemptions r
          where r.code = p.code and public.first_pro_payment(r.redeemer_id) >= p_from
            and public.first_pro_payment(r.redeemer_id) < p_to)::int as pagaram,
        (select count(*) from public.promoter_redemptions r where r.code = p.code)::int as total
      from public.promoters p
    ) x), '[]'::jsonb);
end $$;
revoke execute on function public.admin_promoter_save(text, text, boolean, text), public.admin_promoter_report(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_promoter_save(text, text, boolean, text), public.admin_promoter_report(timestamptz, timestamptz) to authenticated;

-- Torna rodrigoss1053@gmail.com administrador (painel de moderação)
insert into public.app_admins (user_id) select id from auth.users where email = 'rodrigoss1053@gmail.com' on conflict do nothing;
