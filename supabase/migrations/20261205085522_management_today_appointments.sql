-- Show only today's open slots in Management Today; no phone numbers or
-- broader customer-contact list are included in this summary.
create function elevate_private.management_today_appointments() returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
 eastern_day date:=(now() at time zone 'America/New_York')::date;
 result jsonb;
begin
 if auth.uid() is null or not exists(
  select 1 from public.team_profiles where user_id=auth.uid() and active is true and role='admin'
 ) then raise exception 'Active Management account required' using errcode='42501'; end if;

 select coalesce(jsonb_agg(jsonb_build_object(
  'customer_name',a.customer_name,
  'time',to_char(a.appointment_at at time zone 'America/New_York','FMHH12:MI AM'),
  'rep',coalesce(nullif(btrim(p.display_name),''),nullif(btrim(p.full_name),''),'Unassigned')
 ) order by a.appointment_at,a.id),'[]'::jsonb)
 into result
 from elevate_private.store_appointments a
 left join public.team_profiles p on p.user_id=a.assigned_to and p.active is true
 where a.closed_at is null
   and a.appointment_at>=eastern_day::timestamp at time zone 'America/New_York'
   and a.appointment_at<(eastern_day+1)::timestamp at time zone 'America/New_York';
 return result;
end;
$$;
revoke all on function elevate_private.management_today_appointments() from public,anon,authenticated;
grant execute on function elevate_private.management_today_appointments() to authenticated;
create function public.management_today_appointments() returns jsonb
language sql stable security invoker set search_path='' as
$$ select elevate_private.management_today_appointments(); $$;
revoke all on function public.management_today_appointments() from public,anon,authenticated;
grant execute on function public.management_today_appointments() to authenticated;
