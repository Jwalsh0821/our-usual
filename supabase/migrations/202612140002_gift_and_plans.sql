begin;

-- The acknowledgement RPC already calls this predicate. Moving the opening
-- date changes eligibility without recreating or modifying any receipts.
create or replace function public.gift_pending(p_visit_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from public.approved_members as member
    where member.user_id = (select auth.uid()) and member.role = 'writer'
      and now() >= timestamptz '2026-12-17 00:00:00 America/New_York'
      and exists (select from public.visits where id = p_visit_id and featured and not is_deleting)
      and not exists (select from usual_private.gift_openings where user_id = member.user_id)
  )
$$;

-- A new plan can retry the same selection. Replacing a different selection
-- requires its ID, even for an older client that still calls set_plan directly.
create or replace function public.set_plan(p_day date, p_cafe_id uuid, p_id uuid default null)
returns public.plans language plpgsql security definer set search_path = ''
as $$
declare result public.plans;
begin
  perform usual_private.require_member();
  if p_day is null or p_day < (now() at time zone 'America/New_York')::date then
    raise exception 'Pick today or a future morning.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(190115, 1);
  if exists (
    select from public.visits v left join public.plans p on p.id = v.plan_id
      where v.day = p_day or v.plan_id = p_id or p.day = p_day
  ) then
    raise exception 'This morning is already in the book. Edit the saved morning.' using errcode = '22023';
  end if;
  if p_id is null then
    select * into result from public.plans where day = p_day;
    if not found then
      insert into public.plans(day, cafe_id) values (p_day, p_cafe_id) returning * into result;
    elsif result.cafe_id is distinct from p_cafe_id then
      raise exception 'There is already a plan for this date. Open the existing plan to change it.' using errcode = '23505';
    end if;
  else
    update public.plans set day = p_day, cafe_id = p_cafe_id where id = p_id returning * into strict result;
  end if;
  return result;
end
$$;

-- Compare what the editor actually saw while holding the same transaction
-- lock as set_plan, cancel_plan and save_visit_checked. A lost reply can
-- safely retry if the requested result is already in place.
create or replace function public.set_plan_checked(
  p_day date, p_cafe_id uuid, p_id uuid, p_expected_day date, p_expected_cafe_id uuid
) returns public.plans language plpgsql security definer set search_path = ''
as $$
begin
  perform usual_private.require_member();
  perform pg_advisory_xact_lock(190115, 1);
  if p_expected_day is null or p_expected_cafe_id is null or not exists (
    select from public.plans where id = p_id and (
      (day = p_expected_day and cafe_id = p_expected_cafe_id) or
      (day = p_day and cafe_id = p_cafe_id)
    )
  ) then
    raise exception 'The plan has changed. Reopen it before making changes.' using errcode = '40001';
  end if;
  return public.set_plan(p_day, p_cafe_id, p_id);
end
$$;

revoke all on function public.gift_pending(uuid), public.set_plan(date,uuid,uuid),
  public.set_plan_checked(date,uuid,uuid,date,uuid) from public, anon, authenticated;
grant execute on function public.gift_pending(uuid), public.set_plan(date,uuid,uuid),
  public.set_plan_checked(date,uuid,uuid,date,uuid) to authenticated;

commit;
