-- Guia de profissionais que acolhem a comunidade (psicólogo, advogado, médico, dentista, por cidade).
-- O próprio profissional se cadastra; só aparece no guia depois que um administrador aprova.
-- A tela do guia fica escondida enquanto app_config 'guia_profissionais_ativo' for false.
-- Rode DEPOIS de 20261202110000_selfie_verification.sql (usa public.is_app_admin()).
-- NÃO aplicar sem revisão: é uma tabela nova; nada existente muda.

create table if not exists public.guide_professionals (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid references auth.users(id) on delete set null,
  name          text not null check (char_length(name) between 2 and 120),
  specialty     text not null check (specialty in ('psicologia', 'advocacia', 'medicina', 'odontologia', 'outro')),
  registration  text not null check (char_length(registration) between 3 and 40), -- CRP, OAB, CRM, CRO
  city          text not null check (char_length(city) between 2 and 80),
  uf            text not null check (uf ~ '^[A-Z]{2}$'),
  contact       text check (char_length(contact) <= 160),
  about         text check (char_length(about) <= 500),
  consent_at    timestamptz not null,                       -- aceite para exibir os dados no guia (LGPD)
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at    timestamptz not null default now(),
  approved_by   uuid references auth.users(id) on delete set null,
  approved_at   timestamptz
);

create index if not exists guide_professionals_city_status
  on public.guide_professionals (uf, city, status);

alter table public.guide_professionals enable row level security;

-- a tela fica desligada até você ativar
insert into public.app_config (key, value) values ('guia_profissionais_ativo', 'false')
on conflict (key) do nothing;

-- leitura direta: só os aprovados, e só com a tela ativa
drop policy if exists "guia: leitura pública dos aprovados" on public.guide_professionals;
create policy "guia: leitura pública dos aprovados" on public.guide_professionals
  for select to anon, authenticated
  using (status = 'approved' and coalesce((select value #>> '{}' from public.app_config where key = 'guia_profissionais_ativo') = 'true', false));

-- o profissional vê o próprio cadastro, mesmo pendente ou recusado
drop policy if exists "guia: dono lê o próprio" on public.guide_professionals;
create policy "guia: dono lê o próprio" on public.guide_professionals
  for select to authenticated
  using (user_id = auth.uid());

-- administradores veem tudo
drop policy if exists "guia: admin lê" on public.guide_professionals;
create policy "guia: admin lê" on public.guide_professionals
  for select to authenticated
  using (public.is_app_admin());

-- sem escrita direta: cadastro e aprovação passam pelas funções abaixo
revoke insert, update, delete on public.guide_professionals from anon, authenticated;
grant select on public.guide_professionals to anon, authenticated;

-- ---------- Funções ----------

-- lista pública de aprovados por UF e cidade (respeita o interruptor)
create or replace function public.guide_list(p_uf text default null, p_city text default null)
returns table (id uuid, name text, specialty text, registration text, city text, uf text, contact text, about text)
language sql stable security definer set search_path = public as $$
  select g.id, g.name, g.specialty, g.registration, g.city, g.uf, g.contact, g.about
  from public.guide_professionals g
  where g.status = 'approved'
    and coalesce((select value #>> '{}' from public.app_config where key = 'guia_profissionais_ativo') = 'true', false)
    and (p_uf is null or g.uf = upper(p_uf))
    and (p_city is null or lower(g.city) = lower(p_city))
  order by g.specialty, g.name
  limit 200;
$$;

-- o próprio profissional se cadastra; entra como pendente
create or replace function public.guide_register(p_name text, p_specialty text, p_registration text,
  p_city text, p_uf text, p_contact text, p_about text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'entre na conta para se cadastrar'; end if;
  if exists (select 1 from public.guide_professionals where user_id = auth.uid() and status <> 'rejected') then
    raise exception 'você já tem um cadastro no guia';
  end if;
  insert into public.guide_professionals (user_id, name, specialty, registration, city, uf, contact, about, consent_at)
  values (auth.uid(), trim(p_name), p_specialty, trim(p_registration), trim(p_city), upper(trim(p_uf)),
          nullif(trim(p_contact), ''), nullif(trim(p_about), ''), now())
  returning id into v_id;
  return v_id;
end $$;

-- administrador: fila de cadastros por status
create or replace function public.admin_guide_list(p_status text default 'pending')
returns table (id uuid, user_id uuid, name text, specialty text, registration text, city text, uf text,
               contact text, about text, status text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_app_admin() then raise exception 'acesso restrito a administradores'; end if;
  return query
    select g.id, g.user_id, g.name, g.specialty, g.registration, g.city, g.uf, g.contact, g.about, g.status, g.created_at
    from public.guide_professionals g
    where g.status = p_status
    order by g.created_at;
end $$;

-- administrador: aprova ou recusa
create or replace function public.admin_guide_review(p_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_app_admin() then raise exception 'acesso restrito a administradores'; end if;
  update public.guide_professionals
     set status = case when p_approve then 'approved' else 'rejected' end,
         approved_by = auth.uid(), approved_at = now()
   where id = p_id;
end $$;

-- administrador: liga ou desliga a tela do guia
create or replace function public.admin_guide_toggle(p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_app_admin() then raise exception 'acesso restrito a administradores'; end if;
  update public.app_config set value = to_jsonb(p_on::text) where key = 'guia_profissionais_ativo';
end $$;

grant execute on function public.guide_list(text, text) to anon, authenticated;
grant execute on function public.guide_register(text, text, text, text, text, text, text) to authenticated;
grant execute on function public.admin_guide_list(text) to authenticated;
grant execute on function public.admin_guide_review(uuid, boolean) to authenticated;
grant execute on function public.admin_guide_toggle(boolean) to authenticated;
