-- =====================================================================
--  Basher · 2026-12-02
--  1) Ligações de voz/vídeo (conversas e grupos)
--  2) Recibo de leitura ("visto") com opção de esconder (Pro)
--  3) ID de indicação Pro (1 mês grátis para conta nova, até 2 dias)
--  4) Tabelas de push (iOS / Android / Web) com respeito ao "silenciar"
--  Rode inteiro no SQL Editor DEPOIS do schema principal. Pode rodar de novo.
-- =====================================================================

insert into public.app_config (key, value) values
  ('referral_window_hours', '48'),   -- conta nova pode usar um ID por até 2 dias
  ('referral_days',         '30')    -- quanto tempo de Pro o ID dá
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
--  Membros: aceitar ligações desta conversa + "visto" público
-- ---------------------------------------------------------------------
alter table public.conversation_members add column if not exists calls_enabled boolean not null default true;
alter table public.conversation_members add column if not exists seen_at timestamptz;
grant update (last_read_at, muted, calls_enabled) on public.conversation_members to authenticated;

alter table public.profile_private add column if not exists hide_read_receipts boolean not null default false;
grant update (hide_read_receipts) on public.profile_private to authenticated;

-- esconder o "visto" é recurso Pro
create or replace function public.guard_profile_private()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.birthdate is not null and new.birthdate > (current_date - interval '18 years')::date then
    raise exception 'UNDERAGE' using hint = 'Basher é só para maiores de 18 anos.';
  end if;
  if tg_op = 'UPDATE' then
    if old.age_verified_at is not null and new.birthdate is distinct from old.birthdate
       and coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'BIRTHDATE_LOCKED';
    end if;
    if new.incognito and not old.incognito and not public.is_pro(new.id) then
      raise exception 'PRO_REQUIRED';
    end if;
    if new.hide_read_receipts and not old.hide_read_receipts and not public.is_pro(new.id) then
      raise exception 'PRO_REQUIRED';
    end if;
  end if;
  return new;
end $$;

-- "visto" só é gravado se a pessoa não escondeu (e ainda é Pro)
create or replace function public.receipts_hidden(p_uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select pp.hide_read_receipts from public.profile_private pp where pp.id = p_uid), false)
         and public.is_pro(p_uid)
$$;

create or replace function public.mark_read(p_conv uuid)
returns void language sql security definer set search_path = '' as $$
  update public.conversation_members
     set last_read_at = now(),
         seen_at = case when public.receipts_hidden(auth.uid()) then seen_at else now() end
   where conversation_id = p_conv and user_id = auth.uid()
$$;

-- Até quando cada outra pessoa viu a conversa (null = escondeu / nunca viu).
-- Quem esconde o próprio "visto" também não vê o dos outros (igual WhatsApp).
create or replace function public.conversation_seen(p_conv uuid)
returns table (user_id uuid, seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id,
         case when public.receipts_hidden(auth.uid()) or public.receipts_hidden(m.user_id) then null else m.seen_at end
    from public.conversation_members m
   where m.conversation_id = p_conv and m.user_id <> auth.uid() and public.is_member(p_conv)
$$;

-- ---------------------------------------------------------------------
--  Ligações
-- ---------------------------------------------------------------------
create table if not exists public.calls (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  caller_id       uuid references public.profiles(id) on delete set null,
  kind            text not null check (kind in ('audio','video')),
  status          text not null default 'ringing' check (status in ('ringing','active','ended','missed','declined')),
  targets         uuid[] not null default '{}',   -- quem toca (respeita calls_enabled)
  created_at      timestamptz not null default now(),
  answered_at     timestamptz,
  ended_at        timestamptz
);
create index if not exists calls_conv_idx on public.calls (conversation_id, created_at desc);
alter table public.calls enable row level security;
drop policy if exists "calls: membros" on public.calls;
create policy "calls: membros" on public.calls for select to authenticated
  using (public.is_member(conversation_id));
revoke insert, update, delete on public.calls from authenticated;

-- Pode ligar? Conversa direta: os dois já trocaram mensagem e o outro aceita ligações daqui.
create or replace function public.can_call(p_conv uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_group boolean; v_peer uuid; v_ok boolean;
begin
  if me is null or not public.is_member(p_conv, me) then return jsonb_build_object('ok', false, 'reason', 'NOT_MEMBER'); end if;
  select is_group into v_group from public.conversations where id = p_conv;
  if v_group then
    return jsonb_build_object('ok', exists (select 1 from public.conversation_members
      where conversation_id = p_conv and user_id <> me and calls_enabled), 'reason', 'NO_TARGETS');
  end if;
  v_peer := public.direct_peer(p_conv, me);
  if v_peer is null or public.is_blocked_pair(me, v_peer) then return jsonb_build_object('ok', false, 'reason', 'BLOCKED'); end if;
  v_ok := exists (select 1 from public.messages where conversation_id = p_conv and sender_id = me and deleted_at is null)
      and exists (select 1 from public.messages where conversation_id = p_conv and sender_id = v_peer and deleted_at is null);
  if not v_ok then return jsonb_build_object('ok', false, 'reason', 'CALL_NEEDS_CHAT'); end if;
  if not (select calls_enabled from public.conversation_members where conversation_id = p_conv and user_id = v_peer) then
    return jsonb_build_object('ok', false, 'reason', 'CALLS_DISABLED');
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.start_call(p_conv uuid, p_kind text default 'audio')
returns public.calls language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_check jsonb; v_row public.calls;
begin
  v_check := public.can_call(p_conv);
  if not (v_check->>'ok')::boolean then raise exception '%', v_check->>'reason'; end if;
  -- encerra chamadas antigas que ficaram "tocando"
  update public.calls set status = 'missed', ended_at = now()
   where conversation_id = p_conv and status = 'ringing' and created_at < now() - interval '60 seconds';
  insert into public.calls (conversation_id, caller_id, kind, targets)
  values (p_conv, me, case when p_kind = 'video' then 'video' else 'audio' end,
          coalesce((select array_agg(m.user_id) from public.conversation_members m
                     where m.conversation_id = p_conv and m.user_id <> me and m.calls_enabled
                       and not public.is_blocked_pair(me, m.user_id)), '{}'))
  returning * into v_row;
  return v_row;
end $$;

create or replace function public.update_call(p_call uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.calls;
begin
  select * into v from public.calls where id = p_call;
  if v.id is null or not public.is_member(v.conversation_id) then raise exception 'NOT_FOUND'; end if;
  if p_status not in ('active','ended','missed','declined') then raise exception 'INVALID'; end if;
  update public.calls set
    status = case when status in ('ended','missed','declined') then status else p_status end,
    answered_at = case when p_status = 'active' then coalesce(answered_at, now()) else answered_at end,
    ended_at = case when p_status <> 'active' then coalesce(ended_at, now()) else ended_at end
  where id = p_call;
end $$;

grant execute on function public.can_call(uuid), public.start_call(uuid, text), public.update_call(uuid, text),
  public.conversation_seen(uuid) to authenticated;

-- ---------------------------------------------------------------------
--  ID de indicação Pro
-- ---------------------------------------------------------------------
create table if not exists public.referral_codes (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  code       text not null unique check (code ~ '^[0-9]{7}$'),
  created_at timestamptz not null default now()
);
create table if not exists public.referral_redemptions (
  redeemer_id uuid primary key references public.profiles(id) on delete cascade,  -- 1 por conta
  referrer_id uuid references public.profiles(id) on delete set null,
  code        text not null,
  created_at  timestamptz not null default now()
);
alter table public.referral_codes enable row level security;
alter table public.referral_redemptions enable row level security;
drop policy if exists "referral: dono" on public.referral_codes;
create policy "referral: dono" on public.referral_codes for select to authenticated using (user_id = auth.uid());
drop policy if exists "redemption: dono" on public.referral_redemptions;
create policy "redemption: dono" on public.referral_redemptions for select to authenticated
  using (redeemer_id = auth.uid() or referrer_id = auth.uid());
revoke insert, update, delete on public.referral_codes, public.referral_redemptions from authenticated;

-- Quem é Pro ganha um número fixo de 7 dígitos (não é link).
create or replace function public.my_referral_code()
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v text; i int := 0;
begin
  if me is null then raise exception 'AUTH_REQUIRED'; end if;
  select code into v from public.referral_codes where user_id = me;
  if v is not null then return case when public.is_pro(me) then v else null end; end if;
  if not public.is_pro(me) then return null; end if;
  loop
    v := lpad((floor(random() * 9000000) + 1000000)::int::text, 7, '0');
    begin
      insert into public.referral_codes (user_id, code) values (me, v);
      return v;
    exception when unique_violation then
      i := i + 1; if i > 20 then raise exception 'TRY_AGAIN'; end if;
    end;
  end loop;
end $$;

create or replace function public.referral_window_open(p_uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select u.created_at > now() - make_interval(hours => (public.cfg('referral_window_hours'))::int)
                     from auth.users u where u.id = p_uid), false)
     and not exists (select 1 from public.referral_redemptions r where r.redeemer_id = p_uid)
$$;

create or replace function public.redeem_referral(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_ref uuid; v_code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
begin
  if me is null then raise exception 'AUTH_REQUIRED'; end if;
  if exists (select 1 from public.referral_redemptions where redeemer_id = me) then raise exception 'REFERRAL_USED'; end if;
  if not public.referral_window_open(me) then raise exception 'REFERRAL_EXPIRED'; end if;
  select user_id into v_ref from public.referral_codes where code = v_code;
  if v_ref is null or not public.is_pro(v_ref) then raise exception 'REFERRAL_INVALID'; end if;
  if v_ref = me then raise exception 'REFERRAL_SELF'; end if;
  insert into public.referral_redemptions (redeemer_id, referrer_id, code) values (me, v_ref, v_code);
  insert into public.entitlements (user_id) values (me) on conflict do nothing;
  update public.entitlements
     set pro_until = greatest(coalesce(pro_until, now()), now()) + make_interval(days => (public.cfg('referral_days'))::int),
         pro_product_id = coalesce(pro_product_id, 'referral'),
         updated_at = now()
   where user_id = me;
  return public.my_status();
end $$;

grant execute on function public.my_referral_code(), public.redeem_referral(text) to authenticated;
revoke execute on function public.referral_window_open(uuid) from public, anon;

-- my_status com indicação e "visto"
create or replace function public.my_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'is_pro', coalesce(e.pro_until > now(), false),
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
$$;

-- ---------------------------------------------------------------------
--  Push: tokens nativos (iOS APNs / Android FCM) e Web Push
-- ---------------------------------------------------------------------
create table if not exists public.push_tokens (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  token      text not null,
  platform   text not null default 'ios' check (platform in ('ios','android')),
  updated_at timestamptz not null default now(),
  primary key (user_id, token)
);
alter table public.push_tokens drop constraint if exists push_tokens_platform_check;
alter table public.push_tokens add constraint push_tokens_platform_check check (platform in ('ios','android'));
alter table public.push_tokens enable row level security;
drop policy if exists "push_tokens: dono" on public.push_tokens;
create policy "push_tokens: dono" on public.push_tokens for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  subscription jsonb not null,
  created_at   timestamptz not null default now()
);
create unique index if not exists push_subscriptions_endpoint_idx
  on public.push_subscriptions (user_id, (subscription->>'endpoint'));
alter table public.push_subscriptions enable row level security;
drop policy if exists "push_subs: dono" on public.push_subscriptions;
create policy "push_subs: dono" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------
--  Tempo real
-- ---------------------------------------------------------------------
do $$ begin
  begin alter publication supabase_realtime add table public.calls; exception when duplicate_object then null; end;
end $$;

-- Permissões das tabelas novas (sem isto o app recebe 403 ao ler ligações e salvar tokens de push)
grant select on public.calls, public.referral_codes, public.referral_redemptions to authenticated;
grant select, insert, update, delete on public.push_tokens, public.push_subscriptions to authenticated;
grant all on public.calls, public.referral_codes, public.referral_redemptions, public.push_tokens, public.push_subscriptions to service_role;

-- Ligações no iPhone pelo CallKit: token VoIP (PushKit) separado do token de notificação
alter table public.push_tokens drop constraint if exists push_tokens_platform_check;
alter table public.push_tokens add constraint push_tokens_platform_check check (platform in ('ios','android','ios_voip'));
