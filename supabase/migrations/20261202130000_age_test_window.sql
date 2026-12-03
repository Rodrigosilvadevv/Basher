-- Período de testes pelo site: desliga a verificação de idade da Apple/Google
-- por 2 dias. A data de nascimento continua obrigatória e precisa ser 18+.
create or replace function public.age_verification_required()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((public.cfg('require_age_verification'))::boolean, true)
     and not coalesce((select (value #>> '{}')::timestamptz > now() from public.app_config where key = 'age_test_until'), false)
$$;
grant execute on function public.age_verification_required() to anon, authenticated;

-- finalizar cadastro respeita a janela de testes
create or replace function public.complete_onboarding()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); pp public.profile_private; p public.profiles;
begin
  if me is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into pp from public.profile_private where id = me;
  select * into p from public.profiles where id = me;
  if p.suspended_at is not null then raise exception 'SUSPENDED'; end if;
  if char_length(trim(p.display_name)) = 0 then raise exception 'NAME_REQUIRED'; end if;
  if pp.birthdate is null then raise exception 'BIRTHDATE_REQUIRED'; end if;
  if pp.birthdate > (current_date - interval '18 years')::date then raise exception 'UNDERAGE'; end if;
  if pp.accepted_terms_at is null or pp.sensitive_consent_at is null then raise exception 'CONSENT_REQUIRED'; end if;
  if public.age_verification_required() and pp.age_verified_at is null then
    raise exception 'AGE_VERIFICATION_REQUIRED';
  end if;
  update public.profiles set onboarded = true, last_active = now() where id = me;
  return jsonb_build_object('onboarded', true);
end $$;

-- ABRE a janela por 2 dias (desliga sozinha depois)
insert into public.app_config (key, value)
values ('age_test_until', to_jsonb(now() + interval '2 days'))
on conflict (key) do update set value = excluded.value;

-- Para FECHAR antes da hora, rode:
-- update public.app_config set value = to_jsonb(now()) where key = 'age_test_until';
