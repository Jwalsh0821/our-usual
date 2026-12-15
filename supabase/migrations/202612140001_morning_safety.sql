begin;

-- The plan someone opened and the morning they actually had can differ.
-- Check the former under the lock used by set_plan and cancel_plan.
create function public.save_visit_checked(
  p_day date, p_cafe_id uuid default null, p_place text default '',
  p_plan_id uuid default null, p_id uuid default null, p_featured boolean default null,
  p_note text default null, p_expected_day date default null, p_expected_cafe_id uuid default null
) returns public.visits language plpgsql security definer set search_path = ''
as $$
declare
  result public.visits;
  source_plan public.plans;
  place_name text := nullif(trim(p_place), '');
  today date := (now() at time zone 'America/New_York')::date;
begin
  perform usual_private.require_member();
  if p_day is null or p_day > today then
    raise exception 'Pick today or an earlier morning.' using errcode = '22023';
  end if;
  if place_name is null and p_cafe_id is not null then
    select name into strict place_name from public.cafes where id = p_cafe_id;
  end if;
  if place_name is null then
    raise exception 'Add a place for this morning.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(190115, 1);
  if p_id is not null then
    -- Editing the date/place of a saved visit never reassigns another plan.
    update public.visits set day = p_day, cafe_id = p_cafe_id, place = place_name
      where id = p_id and (p_plan_id is null or plan_id = p_plan_id) returning * into result;
    if not found then
      raise exception 'This morning has changed. Open it again before editing.' using errcode = '22023';
    end if;
  else
    if p_plan_id is not null then
      select * into source_plan from public.plans where id = p_plan_id;
      if not found then
        raise exception 'This plan is no longer available. You can still save a morning in Our mornings.' using errcode = '22023';
      end if;
      -- Older installations have only the visit day. Allow their same-day
      -- saves, but require both snapshot fields for a date correction.
      if source_plan.day > today or
         (p_expected_day is null) <> (p_expected_cafe_id is null) or
         source_plan.day <> coalesce(p_expected_day, p_day) or
         (p_expected_cafe_id is not null and source_plan.cafe_id <> p_expected_cafe_id) then
        raise exception 'The plan has changed. Reopen it before saving.' using errcode = '22023';
      end if;
    end if;

    select * into result from public.visits where plan_id = p_plan_id or day = p_day for update;
    if found then
      if result.is_deleting then
        raise exception 'This morning is being deleted.' using errcode = '22023';
      end if;
      if result.day <> p_day or result.plan_id is distinct from p_plan_id
         or result.cafe_id is distinct from p_cafe_id or result.place <> place_name then
        raise exception 'A morning is already saved. Open it to make a correction.' using errcode = '22023';
      end if;
      -- Two phones may save together. A repeated create can add the other
      -- author's first note, but only an edit can replace text or change pins.
      if nullif(trim(p_note), '') is not null then
        insert into public.notes(visit_id,user_id,body) values(result.id,auth.uid(),trim(p_note))
          on conflict (visit_id,user_id) do nothing;
        if not found and exists (select from public.notes
            where visit_id = result.id and user_id = auth.uid() and body <> trim(p_note)) then
          raise exception 'You already added a note. Open the saved morning to edit it.' using errcode = '22023';
        end if;
      end if;
      return result;
    end if;
    insert into public.visits(day,cafe_id,place,plan_id)
      values (p_day,p_cafe_id,place_name,p_plan_id) returning * into result;
  end if;
  if p_featured is true then
    update public.visits set featured = false where featured and id <> result.id;
  end if;
  if p_featured is not null then
    update public.visits set featured = p_featured where id = result.id returning * into result;
  end if;
  if p_note is not null then perform public.save_note(result.id, p_note); end if;
  return result;
end
$$;

-- Keep the original PostgREST route for installed apps, with the same checks.
create or replace function public.save_visit(
  p_day date, p_cafe_id uuid default null, p_place text default '',
  p_plan_id uuid default null, p_id uuid default null, p_featured boolean default null,
  p_note text default null
) returns public.visits language sql security invoker set search_path = ''
as $$
  select public.save_visit_checked(p_day,p_cafe_id,p_place,p_plan_id,p_id,p_featured,p_note)
$$;

-- Do not move the destination of an in-flight notification.
create function usual_private.guard_plan_nudge() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select from usual_private.nudge_attempts where plan_id = old.id and status = 'pending'
      and started_at > now() - interval '1 minute') then
    raise exception 'A nudge is being sent. Try changing the plan again in a moment.' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger guard_plan_nudge before update of day,cafe_id on public.plans
  for each row when (old.day <> new.day or old.cafe_id <> new.cafe_id)
  execute function usual_private.guard_plan_nudge();

-- A plan keeps its ID when moved. Only an attempt on this New York day
-- counts as a duplicate. Reuse the row and issue a fresh ticket on a new day.
create or replace function public.claim_nudge(p_actor uuid,p_plan_id uuid,p_kind text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  attempt usual_private.nudge_attempts;
  devices jsonb;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if p_kind is null or p_kind not in ('meet', 'heading')
      or not exists (select from public.approved_members where user_id = p_actor) then
    raise exception 'This account cannot send this nudge.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(190115, 1);
  if not exists (
    select from public.plans p where p.id = p_plan_id and p.day = today
      and not exists (select from public.visits v where v.plan_id = p.id or v.day = p.day)
  ) then raise exception 'Choose an active morning first.' using errcode = '22023'; end if;
  select * into attempt from usual_private.nudge_attempts
    where plan_id = p_plan_id and sender = p_actor and kind = p_kind
      and (started_at at time zone 'America/New_York')::date = today;
  if attempt.status = 'accepted' then return '{"status":"already_sent"}'; end if;
  if attempt.status = 'uncertain' or
      (attempt.status = 'pending' and attempt.started_at < now() - interval '1 minute') then
    return '{"status":"uncertain"}';
  end if;
  if attempt.status = 'pending' then return '{"status":"pending"}'; end if;

  select jsonb_agg(subscription) into devices from usual_private.subscriptions where user_id <> p_actor;
  if devices is null then return '{"status":"unavailable"}'; end if;
  insert into usual_private.nudge_attempts(plan_id,sender,kind,status) values(p_plan_id,p_actor,p_kind,'pending')
    on conflict(plan_id,sender,kind) do update set ticket = gen_random_uuid(), status = 'pending', started_at = now()
    returning * into attempt;
  return jsonb_build_object('status','claimed','ticket',attempt.ticket,'devices',devices);
end
$$;

-- Looking up the gift is safe to retry. Only acknowledge it after display.
create function public.gift_pending(p_visit_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from public.approved_members as member
    where member.user_id = (select auth.uid()) and member.role = 'writer'
      and now() >= timestamptz '2026-12-25 00:00:00 America/New_York'
      and exists (select from public.visits where id = p_visit_id and featured and not is_deleting)
      and not exists (select from usual_private.gift_openings where user_id = member.user_id)
  )
$$;
create or replace function public.claim_gift_opening(p_visit_id uuid) returns boolean
language sql volatile security definer set search_path = ''
as $$
  with claimed as (
    insert into usual_private.gift_openings (user_id)
    select auth.uid() where public.gift_pending(p_visit_id)
    on conflict (user_id) do nothing
    returning user_id
  )
  select exists (select from claimed)
$$;

revoke all on function usual_private.guard_plan_nudge(), public.claim_nudge(uuid,uuid,text),
  public.save_visit_checked(date,uuid,text,uuid,uuid,boolean,text,date,uuid),
  public.save_visit(date,uuid,text,uuid,uuid,boolean,text),
  public.gift_pending(uuid), public.claim_gift_opening(uuid) from public, anon, authenticated;
grant execute on function public.claim_nudge(uuid,uuid,text) to service_role;
grant execute on function public.save_visit_checked(date,uuid,text,uuid,uuid,boolean,text,date,uuid),
  public.save_visit(date,uuid,text,uuid,uuid,boolean,text),
  public.gift_pending(uuid), public.claim_gift_opening(uuid) to authenticated;

commit;
