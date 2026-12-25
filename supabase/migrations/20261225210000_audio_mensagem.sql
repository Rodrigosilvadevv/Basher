-- Mensagem de áudio no chat e nos grupos. NÃO aplicar sem revisão.
-- Rode DEPOIS de 20261225200000_mod_silenciar_apagar.sql.

alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('text','image','album','album_request','location','tap','system','safe_date','audio'));

drop policy if exists "messages: enviar" on public.messages;
create policy "messages: enviar" on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and kind = any (array['text','image','location','safe_date','audio'])
    and public.is_member(conversation_id)
    and (public.direct_peer(conversation_id) is null or not public.is_blocked_pair(auth.uid(), public.direct_peer(conversation_id)))
    and not public.is_group_muted(conversation_id)
  );
