-- Grupos globais: qualquer pessoa encontra pelo nome e pede para entrar; um admin do grupo aprova.
-- Criar grupo global exige Pro; entrar e conversar é livre. NÃO aplicar sem revisão.
-- Rode DEPOIS de 20261125000000_basher_schema.sql (usa is_pro, is_member, conversation_members).

alter table public.conversations add column if not exists is_public boolean not null default false;
alter table public.conversations add column if not exists member_limit int;

create table if not exists public.group_join_requests (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  status          text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at      timestamptz not null default now(),
  unique (conversation_id, user_id)
);
create index if not exists gjr_conv_pending on public.group_join_requests (conversation_id) where status = 'pending';

alter table public.group_join_requests enable row level security;
drop policy if exists "gjr: dono vê o próprio" on public.group_join_requests;
create policy "gjr: dono vê o próprio" on public.group_join_requests
  for select to authenticated using (user_id = auth.uid());
-- escrita só pelas funções abaixo
revoke insert, update, delete on public.group_join_requests from anon, authenticated;
grant select on public.group_join_requests to authenticated;

-- criar grupo global (só Pro)
create or replace function public.create_public_group(p_title text, p_description text default null, p_limit int default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_id uuid;
begin
  if me is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_title is null or char_length(trim(p_title)) = 0 then raise exception 'TITLE_REQUIRED'; end if;
  if not public.is_pro(me) then raise exception 'PRO_REQUIRED'; end if;
  insert into public.conversations (is_group, is_public, member_limit, title, description, created_by, invite_code)
  values (true, true, nullif(greatest(coalesce(p_limit, 0), 0), 0), left(trim(p_title), 60), left(p_description, 300), me, substr(md5(gen_random_uuid()::text), 1, 10))
  returning id into v_id;
  insert into public.conversation_members (conversation_id, user_id, role) values (v_id, me, 'owner');
  insert into public.messages (conversation_id, sender_id, kind, body) values (v_id, me, 'system', 'Grupo criado');
  return v_id;
end $$;

-- procurar grupos globais pelo nome
create or replace function public.search_public_groups(p_q text default null)
returns table (id uuid, title text, description text, member_count int, member_limit int, is_member boolean, pending boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.title, c.description,
    (select count(*)::int from public.conversation_members m where m.conversation_id = c.id),
    c.member_limit,
    exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.user_id = auth.uid()),
    exists (select 1 from public.group_join_requests r where r.conversation_id = c.id and r.user_id = auth.uid() and r.status = 'pending')
  from public.conversations c
  where c.is_group and c.is_public
    and (p_q is null or char_length(trim(p_q)) = 0 or c.title ilike '%' || p_q || '%')
  order by 4 desc
  limit 30;
$$;

-- pedir para entrar (fica pendente até um admin aprovar)
create or replace function public.request_join_group(p_conv uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_limit int; v_count int;
begin
  if me is null then raise exception 'AUTH_REQUIRED'; end if;
  if not exists (select 1 from public.conversations where id = p_conv and is_group and is_public) then raise exception 'NOT_FOUND'; end if;
  if exists (select 1 from public.conversation_members where conversation_id = p_conv and user_id = me) then return 'member'; end if;
  select member_limit into v_limit from public.conversations where id = p_conv;
  if v_limit is not null then
    select count(*) into v_count from public.conversation_members where conversation_id = p_conv;
    if v_count >= v_limit then raise exception 'GROUP_FULL'; end if;
  end if;
  insert into public.group_join_requests (conversation_id, user_id, status)
  values (p_conv, me, 'pending')
  on conflict (conversation_id, user_id) do update set status = 'pending', created_at = now();
  return 'pending';
end $$;

-- admin: lista de pedidos pendentes de um grupo
create or replace function public.group_requests(p_conv uuid)
returns table (user_id uuid, display_name text, avatar_url text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.conversation_members where conversation_id = p_conv and user_id = auth.uid() and role in ('owner','admin')) then
    raise exception 'FORBIDDEN';
  end if;
  return query
    select r.user_id, p.display_name, p.avatar_url, r.created_at
    from public.group_join_requests r join public.profiles p on p.id = r.user_id
    where r.conversation_id = p_conv and r.status = 'pending'
    order by r.created_at;
end $$;

-- admin: aprova ou recusa um pedido
create or replace function public.review_join_request(p_conv uuid, p_user uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_limit int; v_count int;
begin
  if not exists (select 1 from public.conversation_members where conversation_id = p_conv and user_id = auth.uid() and role in ('owner','admin')) then
    raise exception 'FORBIDDEN';
  end if;
  if p_approve then
    select member_limit into v_limit from public.conversations where id = p_conv;
    if v_limit is not null then
      select count(*) into v_count from public.conversation_members where conversation_id = p_conv;
      if v_count >= v_limit then raise exception 'GROUP_FULL'; end if;
    end if;
    insert into public.conversation_members (conversation_id, user_id) values (p_conv, p_user) on conflict do nothing;
    update public.group_join_requests set status = 'approved' where conversation_id = p_conv and user_id = p_user;
  else
    update public.group_join_requests set status = 'rejected' where conversation_id = p_conv and user_id = p_user;
  end if;
end $$;

grant execute on function public.create_public_group(text, text, int) to authenticated;
grant execute on function public.search_public_groups(text) to authenticated;
grant execute on function public.request_join_group(uuid) to authenticated;
grant execute on function public.group_requests(uuid) to authenticated;
grant execute on function public.review_join_request(uuid, uuid, boolean) to authenticated;
