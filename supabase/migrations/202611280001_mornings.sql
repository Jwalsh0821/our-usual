begin;

create schema if not exists usual_private;
revoke all on schema usual_private from public, anon, authenticated;
grant usage on schema usual_private to authenticated;

create table public.approved_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null unique check (role in ('writer', 'runner')),
  name text not null check (length(trim(name)) between 1 and 60)
);

create function usual_private.member_role() returns text
language sql stable security definer set search_path = ''
as $$ select role from public.approved_members where user_id = (select auth.uid()) $$;

create function usual_private.require_member() returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if usual_private.member_role() is null then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
end
$$;

create function usual_private.valid_hours(hours jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(hours) <> 'object' then false else
    not exists (
      select from jsonb_each_text(hours) as h(day, hour)
      where day not in ('mon','tue','wed','thu','fri','sat','sun')
         or hour is null or hour !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    ) end
$$;

create table public.cafes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 100),
  maps_url text not null check (
    length(maps_url) <= 2048 and maps_url ~ '^https://maps[.]apple([.]com)?(/|[?]|$)'
  ),
  detail text not null default '' check (length(detail) <= 320),
  hours jsonb not null default '{}' check (usual_private.valid_hours(hours)),
  is_usual boolean not null default false
);

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  day date not null unique,
  cafe_id uuid not null references public.cafes(id)
);

create table public.visits (
  id uuid primary key default gen_random_uuid(),
  day date not null unique,
  cafe_id uuid references public.cafes(id),
  place text not null check (length(trim(place)) between 1 and 200),
  plan_id uuid unique references public.plans(id),
  featured boolean not null default false
);
create unique index one_featured_visit on public.visits(featured) where featured;
create index visits_by_cafe on public.visits(cafe_id, day desc);

create table public.notes (
  visit_id uuid not null references public.visits(id) on delete cascade,
  user_id uuid not null references public.approved_members(user_id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 500),
  primary key(visit_id, user_id)
);

alter table public.approved_members enable row level security;
alter table public.cafes enable row level security;
alter table public.plans enable row level security;
alter table public.visits enable row level security;
alter table public.notes enable row level security;

revoke all on public.approved_members, public.cafes, public.plans, public.visits, public.notes
  from public, anon, authenticated;
grant select on public.approved_members, public.cafes, public.plans, public.visits, public.notes to authenticated;
grant insert (id, name, maps_url, detail, hours, is_usual),
      update (name, maps_url, detail, hours, is_usual) on public.cafes to authenticated;
create policy members_read on public.approved_members for select to authenticated
  using ((select usual_private.member_role()) is not null);
create policy cafes_read on public.cafes for select to authenticated
  using ((select usual_private.member_role()) is not null);
create policy cafes_insert on public.cafes for insert to authenticated
  with check ((select usual_private.member_role()) is not null);
create policy cafes_update on public.cafes for update to authenticated
  using ((select usual_private.member_role()) is not null)
  with check ((select usual_private.member_role()) is not null);
create policy plans_read on public.plans for select to authenticated
  using ((select usual_private.member_role()) is not null);
create policy visits_read on public.visits for select to authenticated
  using ((select usual_private.member_role()) is not null);
create policy notes_read on public.notes for select to authenticated
  using ((select usual_private.member_role()) is not null);

create function public.set_plan(p_day date, p_cafe_id uuid, p_id uuid default null)
returns public.plans language plpgsql security definer set search_path = ''
as $$
declare result public.plans;
begin
  perform usual_private.require_member();
  if p_day is null or p_day < (now() at time zone 'America/New_York')::date then
    raise exception 'Pick today or a future morning.' using errcode = '22023';
  end if;
  -- Only two participants. Serialize plan and history edits across both phones.
  perform pg_advisory_xact_lock(190115, 1);
  if exists (
    select from public.visits v left join public.plans p on p.id = v.plan_id
      where v.day = p_day or v.plan_id = p_id or p.day = p_day
  ) then
    raise exception 'This morning is already in the book. Edit the saved morning.' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.plans(day, cafe_id) values (p_day, p_cafe_id)
      on conflict (day) do update set cafe_id = excluded.cafe_id returning * into result;
  else
    update public.plans set day = p_day, cafe_id = p_cafe_id where id = p_id returning * into strict result;
  end if;
  return result;
end
$$;

create function public.save_note(p_visit_id uuid, p_body text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform usual_private.require_member();
  if nullif(trim(p_body), '') is null then
    delete from public.notes where visit_id = p_visit_id and user_id = auth.uid();
  else
    insert into public.notes(visit_id, user_id, body) values(p_visit_id, auth.uid(), trim(p_body))
      on conflict (visit_id, user_id) do update set body = excluded.body;
  end if;
end
$$;

create function public.save_visit(
  p_day date, p_cafe_id uuid default null, p_place text default '',
  p_plan_id uuid default null, p_id uuid default null, p_featured boolean default null,
  p_note text default null
) returns public.visits language plpgsql security definer set search_path = ''
as $$
declare result public.visits; place_name text := nullif(trim(p_place), '');
begin
  perform usual_private.require_member();
  if p_day is null or p_day > (now() at time zone 'America/New_York')::date then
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
    update public.visits set day = p_day, cafe_id = p_cafe_id, place = place_name,
      plan_id = coalesce(p_plan_id, plan_id) where id = p_id returning * into strict result;
  else
    select * into result from public.visits where plan_id = p_plan_id or day = p_day;
    if result.id is null then
      insert into public.visits(day,cafe_id,place,plan_id)
        values (p_day,p_cafe_id,place_name,p_plan_id) returning * into result;
    elsif result.day <> p_day or result.plan_id is distinct from p_plan_id
       or result.cafe_id is distinct from p_cafe_id or result.place <> place_name then
      raise exception 'A morning is already saved. Open it to make a correction.' using errcode = '22023';
    end if;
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

-- Keep per-device endpoint capabilities and send bookkeeping outside the Data API.
create table usual_private.subscriptions (
  endpoint text primary key check (length(endpoint) between 15 and 4096),
  user_id uuid not null references public.approved_members(user_id) on delete cascade,
  subscription jsonb not null
);
alter table usual_private.subscriptions enable row level security;

create function public.register_push(p_subscription jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare endpoint_url text := p_subscription->>'endpoint';
begin
  perform usual_private.require_member();
  -- Accept only HTTPS push-service endpoints. The edge sender repeats this validation.
  if endpoint_url is null or endpoint_url !~ '^https://(([a-z0-9-]+[.])*push[.]apple[.]com|fcm[.]googleapis[.]com|([a-z0-9-]+[.])*push[.]services[.]mozilla[.]com)/[^[:space:]#]+$'
     or coalesce(p_subscription#>>'{keys,p256dh}', '') !~ '^[A-Za-z0-9_-]{87}={0,2}$'
     or coalesce(p_subscription#>>'{keys,auth}', '') !~ '^[A-Za-z0-9_-]{22}={0,2}$' then
    raise exception 'This push subscription is unsupported.' using errcode = '22023';
  end if;
  insert into usual_private.subscriptions(endpoint,user_id,subscription)
    values(endpoint_url,auth.uid(),jsonb_build_object('endpoint',endpoint_url,'keys',
      jsonb_build_object('p256dh',p_subscription#>>'{keys,p256dh}','auth',p_subscription#>>'{keys,auth}')))
    on conflict (endpoint) do update set subscription = excluded.subscription
    where usual_private.subscriptions.user_id = auth.uid();
  if not found then raise exception 'Renew this device subscription.' using errcode = '22023'; end if;
end
$$;

create function public.unregister_push(p_endpoint text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform usual_private.require_member();
  delete from usual_private.subscriptions where user_id = auth.uid() and endpoint = p_endpoint;
end
$$;

create table usual_private.nudge_attempts (
  plan_id uuid not null references public.plans(id),
  sender uuid not null references public.approved_members(user_id) on delete cascade,
  kind text not null check (kind in ('meet','heading')),
  ticket uuid not null unique default gen_random_uuid(),
  status text not null check (status in ('pending','accepted','unavailable','failed','uncertain')),
  started_at timestamptz not null default now(),
  primary key (plan_id, sender, kind)
);
alter table usual_private.nudge_attempts enable row level security;

-- Edge-only RPC. p_actor is obtained from Supabase Auth's validated bearer token.
create function public.claim_nudge(p_actor uuid,p_plan_id uuid,p_kind text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare member_role text; attempt usual_private.nudge_attempts; devices jsonb;
begin
  select role into member_role from public.approved_members where user_id = p_actor;
  if member_role is null or p_kind is null or p_kind <> (case when member_role = 'writer' then 'meet' else 'heading' end) then
    raise exception 'This account cannot send this nudge.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(190115, 1);
  if not exists (
    select from public.plans p where p.id = p_plan_id
      and p.day = (now() at time zone 'America/New_York')::date
      and not exists (select from public.visits v where v.plan_id = p.id or v.day = p.day)
  ) then raise exception 'Choose an active morning first.' using errcode = '22023'; end if;
  select * into attempt from usual_private.nudge_attempts
    where plan_id = p_plan_id and sender = p_actor and kind = p_kind;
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

create function public.finish_nudge(p_ticket uuid,p_status text,p_expired text[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare sender_id uuid;
begin
  if p_status not in ('accepted','unavailable','failed','uncertain') or p_status is null then
    raise exception 'Invalid sender status.';
  end if;
  update usual_private.nudge_attempts set status = p_status where ticket = p_ticket and status = 'pending'
    returning sender into strict sender_id;
  delete from usual_private.subscriptions where user_id <> sender_id and endpoint = any(p_expired);
end
$$;

revoke all on all tables in schema usual_private from public, anon, authenticated;
revoke all on all functions in schema usual_private from public, anon, authenticated;
grant execute on function usual_private.member_role(), usual_private.valid_hours(jsonb) to authenticated;

revoke all on function public.set_plan(date,uuid,uuid), public.save_note(uuid,text),
  public.save_visit(date,uuid,text,uuid,uuid,boolean,text), public.register_push(jsonb),
  public.unregister_push(text), public.claim_nudge(uuid,uuid,text), public.finish_nudge(uuid,text,text[])
  from public, anon, authenticated;
grant execute on function public.set_plan(date,uuid,uuid), public.save_note(uuid,text),
  public.save_visit(date,uuid,text,uuid,uuid,boolean,text), public.register_push(jsonb),
  public.unregister_push(text) to authenticated;
grant execute on function public.claim_nudge(uuid,uuid,text), public.finish_nudge(uuid,text,text[]) to service_role;

commit;
