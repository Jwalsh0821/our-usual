begin;

create table usual_private.gift_logins (
  user_id uuid primary key references public.approved_members(user_id) on delete cascade,
  lookup_hash text not null unique check (lookup_hash ~ '^[0-9a-f]{64}$')
);
alter table usual_private.gift_logins enable row level security;
revoke all on usual_private.gift_logins from public, anon, authenticated;

-- A device that already holds a gift code can discover its login address.
-- Supabase Auth separately verifies the full code as the account password.
create function public.gift_login_email(p_lookup text) returns text
language sql stable strict security definer set search_path = ''
as $$
  select account.email::text
  from usual_private.gift_logins as gift
  join public.approved_members as member on member.user_id = gift.user_id
  join auth.users as account on account.id = member.user_id
  where gift.lookup_hash = p_lookup and account.email_confirmed_at is not null
$$;
revoke all on function public.gift_login_email(text) from public, anon, authenticated;
grant execute on function public.gift_login_email(text) to anon, authenticated;

commit;
