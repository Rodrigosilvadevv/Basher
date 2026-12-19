-- Avaliação anônima das unidades de saúde do mapa.
-- Ninguém vê quem avaliou: a tabela não é lida direto pelo app; só as funções abaixo,
-- que devolvem médias, contagens e comentários SEM autor. O administrador consegue ver o autor
-- para moderar abuso. NÃO aplicar sem revisão.

create table if not exists public.place_reviews (
  id          uuid primary key default gen_random_uuid(),
  place_key   text not null check (char_length(place_key) between 3 and 40), -- "lat,lng" da unidade
  user_id     uuid not null references auth.users(id) on delete cascade,
  rating      smallint not null check (rating between 1 and 5),
  has_test    boolean,   -- faz testagem?
  has_prep    boolean,   -- oferece PrEP?
  comment     text check (char_length(comment) <= 300),
  hidden      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (place_key, user_id)
);
create index if not exists place_reviews_key on public.place_reviews (place_key) where not hidden;

alter table public.place_reviews enable row level security;
drop policy if exists "reviews: admin lê" on public.place_reviews;
create policy "reviews: admin lê" on public.place_reviews for select to authenticated using (public.is_app_admin());
revoke insert, update, delete on public.place_reviews from anon, authenticated;

-- resumo público e anônimo de um lugar
create or replace function public.place_summary(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'count', count(*),
    'avg', round(avg(rating)::numeric, 1),
    'test_yes', count(*) filter (where has_test), 'test_no', count(*) filter (where has_test = false),
    'prep_yes', count(*) filter (where has_prep), 'prep_no', count(*) filter (where has_prep = false),
    'mine', (select jsonb_build_object('rating', r.rating, 'has_test', r.has_test, 'has_prep', r.has_prep, 'comment', r.comment)
             from public.place_reviews r where r.place_key = p_key and r.user_id = auth.uid()),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('rating', c.rating, 'comment', c.comment, 'at', c.created_at) order by c.created_at desc)
                          from (select rating, comment, created_at from public.place_reviews
                                where place_key = p_key and not hidden and coalesce(comment, '') <> ''
                                order by created_at desc limit 20) c), '[]'::jsonb)
  )
  from public.place_reviews where place_key = p_key and not hidden;
$$;

-- avaliar (uma por pessoa por lugar; avaliar de novo substitui)
create or replace function public.place_review(p_key text, p_rating int, p_has_test boolean, p_has_prep boolean, p_comment text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'entre na conta para avaliar'; end if;
  insert into public.place_reviews (place_key, user_id, rating, has_test, has_prep, comment)
  values (p_key, auth.uid(), p_rating, p_has_test, p_has_prep, nullif(trim(p_comment), ''))
  on conflict (place_key, user_id) do update
    set rating = excluded.rating, has_test = excluded.has_test, has_prep = excluded.has_prep,
        comment = excluded.comment, hidden = false, updated_at = now();
end $$;

-- administrador esconde um comentário abusivo
create or replace function public.admin_hide_review(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_app_admin() then raise exception 'acesso restrito a administradores'; end if;
  update public.place_reviews set hidden = true where id = p_id;
end $$;

grant execute on function public.place_summary(text) to authenticated;
grant execute on function public.place_review(text, int, boolean, boolean, text) to authenticated;
grant execute on function public.admin_hide_review(uuid) to authenticated;
