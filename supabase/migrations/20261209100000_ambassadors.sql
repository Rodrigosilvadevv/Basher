-- Candidatura a embaixador(a): o usuário pede pelo app, o admin aprova e cria o código.
create table if not exists public.ambassador_applications (
  user_id uuid primary key references auth.users(id) on delete cascade,
  instagram text,
  contact text,
  about text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
alter table public.ambassador_applications enable row level security;
revoke all on public.ambassador_applications from anon, authenticated;
grant all on public.ambassador_applications to service_role;

create or replace function public.apply_ambassador(p_instagram text, p_contact text, p_about text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'AUTH_REQUIRED'; end if;
  if length(coalesce(trim(p_about), '')) < 20 then raise exception 'ABOUT_TOO_SHORT'; end if;
  if exists (select 1 from public.promoters where user_id = me and active) then raise exception 'ALREADY_AMBASSADOR'; end if;
  insert into public.ambassador_applications (user_id, instagram, contact, about, status, created_at, reviewed_at, admin_note)
  values (me, nullif(trim(p_instagram), ''), nullif(trim(p_contact), ''), trim(p_about), 'pending', now(), null, null)
  on conflict (user_id) do update set instagram = excluded.instagram, contact = excluded.contact, about = excluded.about,
    status = 'pending', created_at = now(), reviewed_at = null, admin_note = null;
  return public.my_ambassador_status();
end $$;

create or replace function public.my_ambassador_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'is_ambassador', exists (select 1 from public.promoters p where p.user_id = auth.uid() and p.active),
    'application', (select jsonb_build_object('status', a.status, 'created_at', a.created_at, 'admin_note', a.admin_note)
                      from public.ambassador_applications a where a.user_id = auth.uid()))
$$;

create or replace function public.admin_ambassador_list(p_status text default 'pending')
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_guard();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'user_id', a.user_id, 'email', u.email, 'name', pr.display_name, 'instagram', a.instagram,
      'contact', a.contact, 'about', a.about, 'status', a.status, 'created_at', a.created_at,
      'verified', exists (select 1 from public.profiles x where x.id = a.user_id and x.verified_at is not null))
    order by a.created_at)
    from public.ambassador_applications a
    join auth.users u on u.id = a.user_id
    left join public.profiles pr on pr.id = a.user_id
    where a.status = coalesce(p_status, 'pending')), '[]'::jsonb);
end $$;

create or replace function public.admin_ambassador_review(p_user uuid, p_approve boolean, p_code text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_email text; v_name text;
begin
  perform public.admin_guard();
  select u.email, coalesce(pr.display_name, 'Embaixador') into v_email, v_name
    from auth.users u left join public.profiles pr on pr.id = u.id where u.id = p_user;
  if v_email is null then raise exception 'USER_NOT_FOUND'; end if;
  if p_approve then
    perform public.admin_promoter_save(p_code, v_name, true, v_email);
  end if;
  update public.ambassador_applications
     set status = case when p_approve then 'approved' else 'rejected' end, reviewed_at = now(), admin_note = nullif(trim(p_note), '')
   where user_id = p_user;
  return jsonb_build_object('ok', true);
end $$;

-- Selo público "Embaixador Basher"
create or replace function public.ambassador_ids(p_ids uuid[])
returns setof uuid language sql stable security definer set search_path = '' as $$
  select p.user_id from public.promoters p where p.active and p.user_id = any(p_ids)
$$;

revoke execute on function public.apply_ambassador(text, text, text), public.my_ambassador_status(),
  public.admin_ambassador_list(text), public.admin_ambassador_review(uuid, boolean, text, text), public.ambassador_ids(uuid[]) from public, anon;
grant execute on function public.apply_ambassador(text, text, text), public.my_ambassador_status(),
  public.admin_ambassador_list(text), public.admin_ambassador_review(uuid, boolean, text, text), public.ambassador_ids(uuid[]) to authenticated;
