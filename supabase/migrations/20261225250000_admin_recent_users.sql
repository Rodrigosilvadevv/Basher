-- Lista de usuários recentes no painel de admin (pra abrir qualquer usuário,
-- não só os denunciados, e moderar álbuns). NÃO aplicar sem revisão.

create or replace function public.admin_recent_users(p_limit int default 50)
 returns table(id uuid, display_name text, avatar_url text, email text, suspended boolean, created_at timestamptz)
 language plpgsql stable security definer set search_path to ''
as $function$
begin
  perform public.admin_guard();
  return query
  select p.id, p.display_name, p.avatar_url, u.email::text, p.suspended_at is not null, p.created_at
    from public.profiles p join auth.users u on u.id = p.id
   order by p.created_at desc
   limit greatest(1, least(coalesce(p_limit, 50), 200));
end $function$;

grant execute on function public.admin_recent_users(int) to authenticated;
