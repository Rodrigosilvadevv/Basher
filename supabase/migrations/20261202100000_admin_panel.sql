-- =====================================================================
--  Basher · Painel de moderação (/admin)
--  Rode no SQL Editor. Depois troque o e-mail no final e rode a linha
--  do "insert" para virar administrador.
-- =====================================================================

create table if not exists public.app_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;

create table if not exists public.admin_actions (
  id         bigint generated always as identity primary key,
  admin_id   uuid references auth.users(id) on delete set null,
  target_id  uuid,
  action     text not null,
  note       text not null default '',
  created_at timestamptz not null default now()
);
alter table public.admin_actions enable row level security;
revoke all on public.admin_actions from anon, authenticated;

create or replace function public.is_app_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid())
$$;

create or replace function public.admin_guard()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_app_admin() then raise exception 'FORBIDDEN'; end if;
end $$;

-- Números do topo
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
    'pro', (select count(*) from public.entitlements where pro_until > now())
  );
end $$;

-- Denúncias agrupadas por perfil denunciado (menor de idade primeiro)
create or replace function public.admin_reports(p_status text default 'open')
returns table (
  reported_id uuid, display_name text, avatar_url text, suspended boolean, created_at timestamptz,
  total bigint, has_underage boolean, last_at timestamptz, reasons text[], items jsonb
) language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  return query
  select p.id, p.display_name, p.avatar_url, p.suspended_at is not null, p.created_at,
         count(*), bool_or(r.reason = 'underage'), max(r.created_at),
         array_agg(distinct r.reason),
         jsonb_agg(jsonb_build_object('id', r.id, 'reason', r.reason, 'details', r.details, 'status', r.status,
                   'created_at', r.created_at, 'reporter', rp.display_name, 'reporter_id', r.reporter_id)
                   order by r.created_at desc)
    from public.reports r
    join public.profiles p on p.id = r.reported_id
    left join public.profiles rp on rp.id = r.reporter_id
   where (p_status = 'all' or (p_status = 'open' and r.status in ('open','reviewing')) or r.status = p_status)
   group by p.id
   order by bool_or(r.reason = 'underage') desc, count(*) desc, max(r.created_at) desc
   limit 200;
end $$;

-- Ficha de um usuário
create or replace function public.admin_user(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  return (
    select jsonb_build_object(
      'id', p.id, 'display_name', p.display_name, 'bio', p.bio, 'status_text', p.status_text,
      'avatar_url', p.avatar_url, 'onboarded', p.onboarded, 'suspended_at', p.suspended_at,
      'created_at', p.created_at, 'last_active', p.last_active,
      'email', (select u.email from auth.users u where u.id = p.id),
      'is_pro', public.is_pro(p.id),
      'photos', coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'url', ph.url) order by ph.sort) from public.photos ph where ph.user_id = p.id), '[]'),
      'posts', coalesce((select jsonb_agg(jsonb_build_object('id', po.id, 'body', po.body, 'media_url', po.media_url, 'created_at', po.created_at) order by po.created_at desc)
                          from (select * from public.posts where author_id = p.id order by created_at desc limit 20) po), '[]'),
      'reports_received', (select count(*) from public.reports where reported_id = p.id),
      'reports_sent', (select count(*) from public.reports where reporter_id = p.id),
      'history', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'note', a.note, 'created_at', a.created_at) order by a.created_at desc)
                            from public.admin_actions a where a.target_id = p.id), '[]')
    )
    from public.profiles p where p.id = p_id
  );
end $$;

-- Busca por nome, e-mail ou ID
create or replace function public.admin_search(p_q text)
returns table (id uuid, display_name text, avatar_url text, email text, suspended boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  return query
  select p.id, p.display_name, p.avatar_url, u.email::text, p.suspended_at is not null, p.created_at
    from public.profiles p join auth.users u on u.id = p.id
   where p.id::text = trim(p_q) or p.display_name ilike '%' || trim(p_q) || '%' or u.email ilike '%' || trim(p_q) || '%'
   order by p.last_active desc limit 50;
end $$;

-- Ações
create or replace function public.admin_moderate(p_user uuid, p_action text, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  if p_action = 'suspend' then
    update public.profiles set suspended_at = coalesce(suspended_at, now()) where id = p_user;
    update public.reports set status = 'actioned' where reported_id = p_user and status in ('open','reviewing');
  elsif p_action = 'unsuspend' then
    update public.profiles set suspended_at = null where id = p_user;
  elsif p_action = 'dismiss' then
    update public.reports set status = 'dismissed' where reported_id = p_user and status in ('open','reviewing');
  elsif p_action = 'remove_avatar' then
    update public.profiles set avatar_url = null where id = p_user;
  elsif p_action = 'remove_photos' then
    delete from public.photos where user_id = p_user;
    update public.profiles set avatar_url = null where id = p_user;
  elsif p_action = 'remove_posts' then
    delete from public.posts where author_id = p_user;
    delete from public.stories where author_id = p_user;
  elsif p_action = 'clear_bio' then
    update public.profiles set bio = '', status_text = '' where id = p_user;
  else
    raise exception 'INVALID';
  end if;
  insert into public.admin_actions (admin_id, target_id, action, note) values (auth.uid(), p_user, p_action, coalesce(p_note, ''));
  return public.admin_user(p_user);
end $$;

create or replace function public.admin_remove_photo(p_photo uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  perform public.admin_guard();
  delete from public.photos where id = p_photo returning user_id into v_user;
  insert into public.admin_actions (admin_id, target_id, action) values (auth.uid(), v_user, 'remove_photo');
end $$;

revoke execute on function public.admin_guard() from public, anon;
grant execute on function public.is_app_admin(), public.admin_stats(), public.admin_reports(text), public.admin_user(uuid),
  public.admin_search(text), public.admin_moderate(uuid, text, text), public.admin_remove_photo(uuid) to authenticated;

-- ▼▼▼ TROQUE PELO E-MAIL DA SUA CONTA NO BASHER E RODE ▼▼▼
-- insert into public.app_admins (user_id) select id from auth.users where email = 'SEU_EMAIL_AQUI' on conflict do nothing;

-- =====================================================================
--  Fale com a equipe (suporte). As mensagens ficam guardadas até o
--  administrador encerrar o atendimento.
-- =====================================================================
create table if not exists public.support_tickets (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  status          text not null default 'open' check (status in ('open','closed')),
  unread_admin    boolean not null default true,
  unread_user     boolean not null default false,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  closed_at       timestamptz
);
create unique index if not exists support_one_open on public.support_tickets (user_id) where status = 'open';
create table if not exists public.support_messages (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references public.support_tickets(id) on delete cascade,
  sender_id  uuid references public.profiles(id) on delete set null,
  from_admin boolean not null default false,
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists support_messages_ticket_idx on public.support_messages (ticket_id, created_at);
alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
drop policy if exists "support_tickets: dono ou admin" on public.support_tickets;
create policy "support_tickets: dono ou admin" on public.support_tickets for select to authenticated
  using (user_id = auth.uid() or public.is_app_admin());
drop policy if exists "support_messages: dono ou admin" on public.support_messages;
create policy "support_messages: dono ou admin" on public.support_messages for select to authenticated
  using (public.is_app_admin() or exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = auth.uid()));
grant select on public.support_tickets, public.support_messages to authenticated;
revoke insert, update, delete on public.support_tickets, public.support_messages from authenticated;
grant all on public.support_tickets, public.support_messages, public.app_admins, public.admin_actions to service_role;

-- Usuário: atendimento aberto (ou o último) com as mensagens
create or replace function public.support_my_ticket()
returns jsonb language sql security definer set search_path = '' as $$
  with t as (
    select * from public.support_tickets where user_id = auth.uid()
    order by (status = 'open') desc, last_message_at desc limit 1
  ), upd as (
    update public.support_tickets set unread_user = false where id = (select id from t) and unread_user
  )
  select case when (select id from t) is null then null else jsonb_build_object(
    'id', t.id, 'status', t.status, 'closed_at', t.closed_at,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'from_admin', m.from_admin, 'created_at', m.created_at) order by m.created_at)
                            from public.support_messages m where m.ticket_id = t.id), '[]')
  ) end from t right join (select 1) x on true
$$;

-- Usuário manda mensagem (abre atendimento se não tiver). Devolve quem avisar.
create or replace function public.support_send(p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_ticket uuid; v_body text := btrim(coalesce(p_body, ''));
begin
  if me is null then raise exception 'AUTH_REQUIRED'; end if;
  if char_length(v_body) = 0 then raise exception 'EMPTY'; end if;
  -- anti-spam: no máximo 20 mensagens por hora
  if (select count(*) from public.support_messages m join public.support_tickets t on t.id = m.ticket_id
        where t.user_id = me and not m.from_admin and m.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'RATE_LIMIT';
  end if;
  select id into v_ticket from public.support_tickets where user_id = me and status = 'open';
  if v_ticket is null then
    insert into public.support_tickets (user_id) values (me) returning id into v_ticket;
  end if;
  insert into public.support_messages (ticket_id, sender_id, from_admin, body) values (v_ticket, me, false, left(v_body, 2000));
  update public.support_tickets set unread_admin = true, last_message_at = now() where id = v_ticket;
  return jsonb_build_object('ticket_id', v_ticket, 'notify', coalesce((select jsonb_agg(user_id) from public.app_admins), '[]'));
end $$;

-- Admin: lista de atendimentos
create or replace function public.admin_support_list(p_status text default 'open')
returns table (id uuid, user_id uuid, display_name text, avatar_url text, status text, unread boolean,
               last_message_at timestamptz, last_body text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  return query
  select t.id, t.user_id, p.display_name, p.avatar_url, t.status, t.unread_admin, t.last_message_at,
         (select m.body from public.support_messages m where m.ticket_id = t.id order by m.created_at desc limit 1),
         t.created_at
    from public.support_tickets t join public.profiles p on p.id = t.user_id
   where p_status = 'all' or t.status = p_status
   order by t.unread_admin desc, t.last_message_at desc limit 200;
end $$;

create or replace function public.admin_support_thread(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  update public.support_tickets set unread_admin = false where id = p_ticket;
  return (select jsonb_build_object(
    'id', t.id, 'status', t.status, 'user_id', t.user_id, 'display_name', p.display_name, 'avatar_url', p.avatar_url,
    'created_at', t.created_at, 'closed_at', t.closed_at,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'from_admin', m.from_admin, 'created_at', m.created_at) order by m.created_at)
                            from public.support_messages m where m.ticket_id = t.id), '[]'))
    from public.support_tickets t join public.profiles p on p.id = t.user_id where t.id = p_ticket);
end $$;

create or replace function public.admin_support_reply(p_ticket uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_body text := btrim(coalesce(p_body, ''));
begin
  perform public.admin_guard();
  if char_length(v_body) = 0 then raise exception 'EMPTY'; end if;
  insert into public.support_messages (ticket_id, sender_id, from_admin, body) values (p_ticket, auth.uid(), true, left(v_body, 2000));
  update public.support_tickets set unread_user = true, unread_admin = false, last_message_at = now(),
         status = 'open', closed_at = null where id = p_ticket;
  return public.admin_support_thread(p_ticket);
end $$;

create or replace function public.admin_support_close(p_ticket uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  update public.support_tickets set status = 'closed', closed_at = now(), unread_admin = false where id = p_ticket;
end $$;

-- contador para o painel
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
    'support_unread', (select count(*) from public.support_tickets where status = 'open' and unread_admin)
  );
end $$;

grant execute on function public.support_my_ticket(), public.support_send(text), public.admin_support_list(text),
  public.admin_support_thread(uuid), public.admin_support_reply(uuid, text), public.admin_support_close(uuid) to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.support_messages; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.support_tickets; exception when duplicate_object then null; end;
end $$;
