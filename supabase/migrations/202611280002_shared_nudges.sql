begin;

-- Edge-only RPC. p_actor is obtained from Supabase Auth's validated bearer token.
create or replace function public.claim_nudge(p_actor uuid,p_plan_id uuid,p_kind text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare attempt usual_private.nudge_attempts; devices jsonb;
begin
  if p_kind is null or p_kind not in ('meet', 'heading')
      or not exists (select from public.approved_members where user_id = p_actor) then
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

commit;
