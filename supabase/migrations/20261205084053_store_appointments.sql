-- The single-store workspace shares appointments only with active members.
-- Do not expose a contact table, customer search, or an unauthenticated route.
create table elevate_private.store_appointments (
 id uuid primary key,
 assigned_to uuid references public.team_profiles(user_id) on delete set null,
 customer_name text,
 phone text,
 appointment_at timestamptz not null,
 closed_at timestamptz,
 version integer not null default 1,
 created_at timestamptz not null default now(),
 check ((closed_at is null and customer_name is not null and phone is not null)
     or (closed_at is not null and customer_name is null and phone is null))
);
create index store_appointment_open_time on elevate_private.store_appointments(appointment_at,id) where closed_at is null;
create index store_appointment_assignment on elevate_private.store_appointments(assigned_to);
alter table elevate_private.store_appointments enable row level security;
revoke all on elevate_private.store_appointments from public,anon,authenticated;

create function elevate_private.store_appointment_action(
 p_action text,p_id uuid,p_name text,p_phone text,p_day date,p_time time without time zone,p_version integer
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare
 actor uuid:=auth.uid();
 actor_role text;
 slot timestamptz;
 local_slot timestamp without time zone;
 cleaned_name text;
 cleaned_phone text;
 target elevate_private.store_appointments%rowtype;
 result jsonb;
begin
 select role into actor_role from public.team_profiles
 where user_id=actor and active is true and role in ('employee','admin') for share;
 if not found then raise exception 'Active Elevate account required' using errcode='42501'; end if;

 if p_action='list' then
  select coalesce(jsonb_agg(jsonb_build_object(
   'id',a.id,'customer_name',a.customer_name,'phone',a.phone,
   'day',to_char(a.appointment_at at time zone 'America/New_York','YYYY-MM-DD'),
   'time',to_char(a.appointment_at at time zone 'America/New_York','HH24:MI'),
   'past_due',a.appointment_at<now(),
   'rep',coalesce(nullif(btrim(p.display_name),''),nullif(btrim(p.full_name),''),'Unassigned'),
   'can_manage',coalesce(a.assigned_to=actor,false) or actor_role='admin',
   'version',a.version
  ) order by a.appointment_at,a.id),'[]'::jsonb) into result
  from elevate_private.store_appointments a
  left join public.team_profiles p on p.user_id=a.assigned_to and p.active is true
  where a.closed_at is null;
  return result;
 end if;

 if p_action is null or p_action not in ('create','reschedule','close','delete') or p_id is null then
  raise exception 'Choose a valid appointment action' using errcode='22023';
 end if;
 if p_action in ('create','reschedule') then
  if p_day is null or not isfinite(p_day) or p_time is null or p_time>=time '24:00'
     or extract(second from p_time)<>0 then
   raise exception 'Enter an appointment date and time' using errcode='22023'; end if;
  local_slot:=p_day+p_time;
  slot:=local_slot at time zone 'America/New_York';
  if (slot at time zone 'America/New_York')<>local_slot or slot<date_trunc('minute',now()) then
   raise exception 'Choose a valid upcoming time in Eastern Time' using errcode='22023'; end if;
 end if;

 if p_action='create' then
  cleaned_name:=btrim(p_name);
  cleaned_phone:=regexp_replace(btrim(p_phone),'[^0-9+]','','g');
  if cleaned_name is null or char_length(cleaned_name) not between 1 and 100 or cleaned_name ~ '[[:cntrl:]]'
    then raise exception 'Enter a customer name' using errcode='22023'; end if;
  if p_phone is null or char_length(p_phone)>32 or btrim(p_phone) !~ '^[+0-9(). -]+$'
     or cleaned_phone !~ '^[+]?[0-9]{7,15}$'
    then raise exception 'Enter a valid phone number' using errcode='22023'; end if;
  insert into elevate_private.store_appointments(id,assigned_to,customer_name,phone,appointment_at)
   values(p_id,actor,cleaned_name,cleaned_phone,slot) on conflict(id) do nothing returning * into target;
  if not found then
   select * into target from elevate_private.store_appointments where id=p_id;
   if target.assigned_to is distinct from actor or target.closed_at is not null
      or target.customer_name is distinct from cleaned_name or target.phone is distinct from cleaned_phone
      or target.appointment_at is distinct from slot then
    raise exception 'This appointment was already saved or changed. Refresh the list.' using errcode='40001';
   end if;
  end if;
  return jsonb_build_object('status','saved','id',target.id);
 end if;

 select * into target from elevate_private.store_appointments where id=p_id for update;
 if not found or (actor_role<>'admin' and target.assigned_to is distinct from actor) then
  raise exception 'Only the assigned rep or Management can change this appointment' using errcode='42501'; end if;
 if p_version is distinct from target.version or target.closed_at is not null then
  raise exception 'The appointment changed. Refresh the list and try again.' using errcode='40001'; end if;
 if p_action='reschedule' then
  update elevate_private.store_appointments set appointment_at=slot,version=version+1 where id=p_id;
 elsif p_action='close' then
  -- Keep only non-contact metadata once the appointment is closed.
  update elevate_private.store_appointments set closed_at=now(),customer_name=null,phone=null,version=version+1 where id=p_id;
 else
  delete from elevate_private.store_appointments where id=p_id;
 end if;
 return jsonb_build_object('status',case p_action when 'reschedule' then 'saved' when 'close' then 'closed' else 'deleted' end);
end;
$$;

revoke all on function elevate_private.store_appointment_action(text,uuid,text,text,date,time without time zone,integer) from public,anon,authenticated;
grant execute on function elevate_private.store_appointment_action(text,uuid,text,text,date,time without time zone,integer) to authenticated;
create function public.store_appointment_action(
 p_action text,p_id uuid default null,p_name text default null,p_phone text default null,
 p_day date default null,p_time time without time zone default null,p_version integer default null
) returns jsonb language sql security invoker set search_path=''
as $$ select elevate_private.store_appointment_action(p_action,p_id,p_name,p_phone,p_day,p_time,p_version); $$;
revoke all on function public.store_appointment_action(text,uuid,text,text,date,time without time zone,integer) from public,anon,authenticated;
grant execute on function public.store_appointment_action(text,uuid,text,text,date,time without time zone,integer) to authenticated;
