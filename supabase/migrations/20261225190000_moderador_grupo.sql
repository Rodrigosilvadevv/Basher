-- Cargo de moderador em grupos. O dono/admin nomeia moderadores; eles podem remover membros
-- comuns (nunca o dono, admins ou outros moderadores). NÃO aplicar sem revisão.
-- Rode DEPOIS de 20261125000000_basher_schema.sql.

-- permite o novo cargo
alter table public.conversation_members drop constraint if exists conversation_members_role_check;
alter table public.conversation_members add constraint conversation_members_role_check
  check (role in ('owner', 'admin', 'moderator', 'member'));

-- dono/admin nomeia ou tira moderador (não mexe em dono nem admin)
create or replace function public.set_group_role(p_conv uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_role not in ('member', 'moderator') then raise exception 'BAD_ROLE'; end if;
  if not exists (select 1 from public.conversation_members
                 where conversation_id = p_conv and user_id = auth.uid() and role in ('owner', 'admin')) then
    raise exception 'FORBIDDEN';
  end if;
  update public.conversation_members set role = p_role
   where conversation_id = p_conv and user_id = p_user and role in ('member', 'moderator');
end $$;

-- remover membro: dono/admin removem qualquer um menos o dono; moderador só remove membro comum
create or replace function public.remove_group_member(p_conv uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_caller text; v_target text;
begin
  select role into v_caller from public.conversation_members where conversation_id = p_conv and user_id = auth.uid();
  if v_caller is null or v_caller not in ('owner', 'admin', 'moderator') then raise exception 'FORBIDDEN'; end if;
  select role into v_target from public.conversation_members where conversation_id = p_conv and user_id = p_user;
  if v_target is null then return; end if;
  if v_target = 'owner' then raise exception 'FORBIDDEN'; end if;
  if v_caller = 'moderator' and v_target in ('admin', 'moderator') then raise exception 'FORBIDDEN'; end if;
  delete from public.conversation_members where conversation_id = p_conv and user_id = p_user;
end $$;

grant execute on function public.set_group_role(uuid, uuid, text) to authenticated;
