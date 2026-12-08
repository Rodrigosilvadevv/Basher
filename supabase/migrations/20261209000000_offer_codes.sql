-- Códigos de oferta da Apple ligados às promotoras + comissão só sobre pagamento real.
create or replace function public.attach_offer_code(p_user uuid, p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare v text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if not exists (select 1 from public.promoters where code = v and active) then return; end if;
  if exists (select 1 from public.referral_redemptions where redeemer_id = p_user) then return; end if;
  insert into public.promoter_redemptions (redeemer_id, code) values (p_user, v) on conflict (redeemer_id) do nothing;
end $$;
revoke execute on function public.attach_offer_code(uuid, text) from public, anon, authenticated;
grant execute on function public.attach_offer_code(uuid, text) to service_role;

-- O mês grátis do código (preço 0) não conta como pagamento: a comissão vale na 1ª cobrança real.
create or replace function public.first_pro_payment(p_uid uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select min(coalesce(pu.purchased_at, pu.created_at)) from public.purchases pu
   where pu.user_id = p_uid and pu.kind = 'pro' and pu.revoked_at is null
     and coalesce(nullif(pu.raw->>'price', '')::numeric, 1) > 0
$$;
revoke execute on function public.first_pro_payment(uuid) from public, anon, authenticated;
