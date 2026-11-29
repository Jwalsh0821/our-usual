begin;

-- One receipt per recipient, including across Safari and Home Screen installs.
create table usual_private.gift_openings (
  user_id uuid primary key references public.approved_members(user_id) on delete cascade
);
alter table usual_private.gift_openings enable row level security;
revoke all on usual_private.gift_openings from public, anon, authenticated;

create function public.claim_gift_opening(p_visit_id uuid) returns boolean
language sql volatile security definer set search_path = ''
as $$
  with claimed as (
    insert into usual_private.gift_openings (user_id)
    select member.user_id
    from public.approved_members as member
    where member.user_id = (select auth.uid()) and member.role = 'writer'
      and now() >= timestamptz '2026-12-25 00:00:00 America/New_York'
      and exists (select from public.visits where id = p_visit_id and featured)
    on conflict (user_id) do nothing
    returning user_id
  )
  select exists (select from claimed)
$$;
revoke all on function public.claim_gift_opening(uuid) from public, anon, authenticated;
grant execute on function public.claim_gift_opening(uuid) to authenticated;

commit;
