-- =====================================================================
--  1) Permissões do servidor (corrige o erro 500 da função push-notify
--     ao ligar/mandar mensagem: a função não conseguia ler as tabelas)
--  2) Vídeos no álbum privado: 1 por álbum no grátis, até 3 no Pro
-- =====================================================================
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

insert into public.app_config (key, value) values
  ('album_videos_free', '1'),
  ('album_videos_pro',  '3')
on conflict (key) do nothing;

create or replace function public.guard_album_video()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_max int;
begin
  if new.media_type <> 'video' then return new; end if;
  v_max := case when public.is_pro(new.owner_id) then (public.cfg('album_videos_pro'))::int
                else (public.cfg('album_videos_free'))::int end;
  if (select count(*) from public.album_items where album_id = new.album_id and media_type = 'video') >= v_max then
    raise exception 'VIDEO_LIMIT' using hint = v_max::text;
  end if;
  return new;
end $$;

drop trigger if exists album_video_limit on public.album_items;
create trigger album_video_limit before insert on public.album_items
  for each row execute function public.guard_album_video();
