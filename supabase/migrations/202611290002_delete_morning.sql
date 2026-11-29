begin;

-- Keep the visit visible while its photos are removed through the Storage API.
-- Either member can resume an interrupted deletion from the same morning.
alter table public.visits add column is_deleting boolean not null default false;

create policy morning_photos_open_visit on storage.objects as restrictive for insert to authenticated
with check (bucket_id <> 'morning-photos' or exists (
  select from public.visits v where v.id::text = split_part(storage.objects.name, '/', 1) and not v.is_deleting
));
create policy morning_photos_delete_visit on storage.objects for delete to authenticated
using (
  bucket_id = 'morning-photos' and (select usual_private.member_role()) is not null
  and exists (select from public.visits v where v.id::text = split_part(storage.objects.name, '/', 1) and v.is_deleting)
);

-- Storage checks the caller policy before its final server-side metadata
-- write. Lock this particular visit until the actual INSERT commits too, so
-- an upload cannot finish behind a deletion that already listed its photos.
create function usual_private.lock_photo_visit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform from public.visits where id::text = split_part(new.name, '/', 1) and not is_deleting for share;
  if not found then raise exception 'This morning is no longer available for a photo.' using errcode = '22023'; end if;
  return null;
end $$;
create trigger lock_morning_photo_visit after insert on storage.objects
  for each row when (new.bucket_id = 'morning-photos') execute function usual_private.lock_photo_visit();

create function usual_private.keep_deleting_visit() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'This morning is being deleted.' using errcode = '22023';
end $$;
create trigger keep_deleting_visit before update on public.visits
  for each row when (old.is_deleting) execute function usual_private.keep_deleting_visit();

create or replace function public.save_note(p_visit_id uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform usual_private.require_member();
  perform from public.visits where id = p_visit_id and not is_deleting for share;
  if not found then raise exception 'This morning is no longer available to edit.' using errcode = '22023'; end if;
  if nullif(trim(p_body), '') is null then
    delete from public.notes where visit_id = p_visit_id and user_id = auth.uid();
  else
    insert into public.notes(visit_id,user_id,body) values(p_visit_id,auth.uid(),trim(p_body))
      on conflict (visit_id,user_id) do update set body = excluded.body;
  end if;
end $$;

create function public.begin_delete_visit(p_id uuid, p_day date, p_place text) returns text[]
language plpgsql security definer set search_path = '' as $$
declare chosen public.visits;
begin
  perform usual_private.require_member();
  perform pg_advisory_xact_lock(190115, 1);
  select * into chosen from public.visits where id = p_id for update;
  if not found then return array[]::text[]; end if;
  if chosen.day is distinct from p_day or chosen.place is distinct from p_place then
    raise exception 'This morning has changed. Open it again before deleting.' using errcode = '22023';
  end if;
  if not chosen.is_deleting then
    update public.visits set is_deleting = true, featured = false where id = p_id;
  end if;
  return array(select name from storage.objects
    where bucket_id = 'morning-photos' and split_part(name, '/', 1) = p_id::text order by name);
end $$;

create function public.finish_delete_visit(p_id uuid) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare chosen public.visits; finished_plans uuid[];
begin
  perform usual_private.require_member();
  perform pg_advisory_xact_lock(190115, 1);
  select * into chosen from public.visits where id = p_id for update;
  if not found then return array[]::uuid[]; end if;
  if not chosen.is_deleting then raise exception 'Confirm deletion first.' using errcode = '22023'; end if;
  if exists (select from storage.objects where bucket_id = 'morning-photos' and split_part(name, '/', 1) = p_id::text) then
    raise exception 'Some photos are still here. Try deleting this morning again.' using errcode = '22023';
  end if;
  delete from public.visits where id = p_id; -- Its notes cascade in the same transaction.
  finished_plans := array(select p.id from public.plans p
    where (p.id = chosen.plan_id or p.day = chosen.day)
      and not exists (select from public.visits v where v.plan_id = p.id or v.day = p.day));
  delete from usual_private.nudge_attempts where plan_id = any(finished_plans);
  delete from public.plans where id = any(finished_plans);
  return finished_plans;
end $$;

revoke all on function usual_private.keep_deleting_visit(), usual_private.lock_photo_visit(), public.begin_delete_visit(uuid,date,text),
  public.finish_delete_visit(uuid) from public, anon, authenticated;
grant execute on function public.begin_delete_visit(uuid,date,text), public.finish_delete_visit(uuid) to authenticated;

commit;
