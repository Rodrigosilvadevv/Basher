-- Destaque de stories: o administrador publica um story que não expira e aparece para todos.
-- Rode DEPOIS de 20261202130000_age_test_window.sql (usa public.is_app_admin()).
-- NÃO aplicar sem revisão. Só o administrador consegue criar destaque; stories comuns continuam
-- expirando em 24 horas, como antes.

alter table public.stories add column if not exists highlight boolean not null default false;

-- criar: sempre o próprio autor; destaque só se for administrador
drop policy if exists "stories: criar" on public.stories;
create policy "stories: criar" on public.stories for insert to authenticated
  with check (author_id = auth.uid() and (highlight = false or public.is_app_admin()));

-- ler: destaque aparece para todo mundo logado (inclusive quem não está no raio);
-- stories comuns seguem a regra antiga (não expirados, sem bloqueio)
drop policy if exists "stories: leitura" on public.stories;
create policy "stories: leitura" on public.stories for select to authenticated
  using (
    author_id = auth.uid()
    or highlight = true
    or (expires_at > now() and not public.is_blocked_pair(author_id, auth.uid()))
  );

create index if not exists stories_highlight_idx on public.stories (author_id) where highlight;
