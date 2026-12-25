-- Moderação de álbuns privados: o admin consegue ver os álbuns de qualquer usuário
-- para avaliar denúncias (drogas, automutilação, etc.) e remover o que viola as regras.
-- NÃO aplicar sem revisão. Rode DEPOIS de 20261125000000_basher_schema.sql.

-- lista os álbuns e itens de um usuário (só admin)
create or replace function public.admin_user_albums(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_app_admin() then raise exception 'FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'title', a.title, 'created_at', a.created_at,
      'items', coalesce((
        select jsonb_agg(jsonb_build_object('id', i.id, 'path', i.path, 'media_type', i.media_type) order by i.created_at)
        from public.album_items i where i.album_id = a.id), '[]'::jsonb)
    ) order by a.created_at)
    from public.albums a where a.owner_id = p_user
  ), '[]'::jsonb);
end $$;

-- remove um item do álbum (só admin). Apaga a linha; o arquivo no storage é removido pelo app.
create or replace function public.admin_delete_album_item(p_item uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_path text;
begin
  if not public.is_app_admin() then raise exception 'FORBIDDEN'; end if;
  select path into v_path from public.album_items where id = p_item;
  delete from public.album_items where id = p_item;
  return v_path;
end $$;

-- remove um álbum inteiro (só admin). Devolve os caminhos para o app apagar do storage.
create or replace function public.admin_delete_album(p_album uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_paths jsonb;
begin
  if not public.is_app_admin() then raise exception 'FORBIDDEN'; end if;
  select coalesce(jsonb_agg(path), '[]'::jsonb) into v_paths from public.album_items where album_id = p_album;
  delete from public.albums where id = p_album;  -- album_items caem por cascade
  return v_paths;
end $$;

grant execute on function public.admin_user_albums(uuid) to authenticated;
grant execute on function public.admin_delete_album_item(uuid) to authenticated;
grant execute on function public.admin_delete_album(uuid) to authenticated;

-- storage: admin pode ler e apagar objetos do bucket 'albums' (gerar link e remover ao moderar).
-- Políticas somam-se às já existentes de dono/compartilhamento; usuário comum não é afetado.
drop policy if exists "albums: admin modera storage" on storage.objects;
create policy "albums: admin modera storage" on storage.objects
  for all to authenticated
  using (bucket_id = 'albums' and public.is_app_admin())
  with check (bucket_id = 'albums' and public.is_app_admin());
