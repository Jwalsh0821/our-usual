begin;

alter table public.cafes add column is_archived boolean not null default false;

create function public.set_cafe_archived(p_id uuid, p_archived boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform usual_private.require_member();
  if p_archived is null then raise exception 'Choose whether to archive this café.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(190115, 1);
  update public.cafes set is_archived = p_archived where id = p_id;
  if not found then raise exception 'This café could not be found.' using errcode = '22023'; end if;
end
$$;

-- Existing plans can keep their café. Fresh choices, including from an older
-- client, must use one that's still in the collection.
create function usual_private.check_plan_cafe() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.cafe_id = old.cafe_id then return null; end if;
  end if;
  if exists (select from public.cafes where id = new.cafe_id and is_archived) then
    raise exception 'This café has been archived. Pick another café or restore it in Places.' using errcode = '22023';
  end if;
  return null;
end
$$;
create trigger plan_cafe_available after insert or update of cafe_id on public.plans
  for each row execute function usual_private.check_plan_cafe();

create function public.cancel_plan(p_id uuid, p_day date, p_cafe_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare chosen public.plans;
begin
  perform usual_private.require_member();
  perform pg_advisory_xact_lock(190115, 1);
  select * into chosen from public.plans where id = p_id;
  if not found then return; end if;
  if chosen.day is distinct from p_day or chosen.cafe_id is distinct from p_cafe_id then
    raise exception 'The plan has changed. Reopen it before canceling.' using errcode = '22023';
  end if;
  if exists (select from public.visits where plan_id = p_id or day = chosen.day) then
    raise exception 'This morning has already been saved. Open it in Our mornings.' using errcode = '22023';
  end if;
  if exists (select from usual_private.nudge_attempts where plan_id = p_id and status = 'pending'
      and started_at > now() - interval '1 minute') then
    raise exception 'A nudge is being sent. Try canceling again in a moment.' using errcode = '22023';
  end if;
  delete from usual_private.nudge_attempts where plan_id = p_id;
  delete from public.plans where id = p_id;
end
$$;

revoke all on function usual_private.check_plan_cafe(), public.set_cafe_archived(uuid,boolean),
  public.cancel_plan(uuid,date,uuid) from public, anon, authenticated;
grant execute on function public.set_cafe_archived(uuid,boolean), public.cancel_plan(uuid,date,uuid) to authenticated;

commit;
