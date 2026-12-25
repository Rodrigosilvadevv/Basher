-- Moderação em grupo: silenciar um membro por um tempo (não consegue enviar) e
-- deixar dono/admin/moderador apagar mensagem de qualquer um. NÃO aplicar sem revisão.
-- Rode DEPOIS de 20261225190000_moderador_grupo.sql.

alter table public.conversation_members add column if not exists muted_until timestamptz;

-- a pessoa está silenciada neste grupo agora?
create or replace function public.is_group_muted(p_conv uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = p_conv and user_id = auth.uid()
      and muted_until is not null and muted_until > now()
  );
$$;

-- recria a regra de envio incluindo o silenciamento temporário
drop policy if exists "messages: enviar" on public.messages;
create policy "messages: enviar" on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and kind = any (array['text','image','location','safe_date'])
    and public.is_member(conversation_id)
    and (public.direct_peer(conversation_id) is null or not public.is_blocked_pair(auth.uid(), public.direct_peer(conversation_id)))
    and not public.is_group_muted(conversation_id)
  );

-- silenciar/liberar um membro (dono/admin/moderador). p_minutes nulo ou 0 = liberar.
create or replace function public.mute_group_member(p_conv uuid, p_user uuid, p_minutes int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_caller text; v_target text;
begin
  select role into v_caller from public.conversation_members where conversation_id = p_conv and user_id = auth.uid();
  if v_caller is null or v_caller not in ('owner','admin','moderator') then raise exception 'FORBIDDEN'; end if;
  select role into v_target from public.conversation_members where conversation_id = p_conv and user_id = p_user;
  if v_target is null or v_target = 'owner' then raise exception 'FORBIDDEN'; end if;
  if v_caller = 'moderator' and v_target in ('admin','moderator') then raise exception 'FORBIDDEN'; end if;
  update public.conversation_members
     set muted_until = case when p_minutes is null or p_minutes <= 0 then null else now() + make_interval(mins => p_minutes) end
   where conversation_id = p_conv and user_id = p_user;
end $$;

-- dono/admin/moderador apaga mensagem de qualquer um no grupo
create or replace function public.mod_delete_message(p_message uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_conv uuid; v_caller text;
begin
  select conversation_id into v_conv from public.messages where id = p_message;
  if v_conv is null then return; end if;
  select role into v_caller from public.conversation_members where conversation_id = v_conv and user_id = auth.uid();
  if v_caller is null or v_caller not in ('owner','admin','moderator') then raise exception 'FORBIDDEN'; end if;
  update public.messages set deleted_at = now(), body = '', meta = '{}'::jsonb where id = p_message;
end $$;

grant execute on function public.is_group_muted(uuid) to authenticated;
grant execute on function public.mute_group_member(uuid, uuid, int) to authenticated;
grant execute on function public.mod_delete_message(uuid) to authenticated;
