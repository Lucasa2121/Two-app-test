-- Keep historic estimates readable. Neither old clients nor new clients can
-- manually insert an estimate. Commission and bonus's automatic paths are separate.
drop policy if exists publish_verified_estimate on public.estimate_publications;
revoke insert on public.estimate_publications from public,anon,authenticated;
revoke insert(employee_id,kind,report_id,plan_id,period_start,period_end,amount)
 on public.estimate_publications from public,anon,authenticated;

-- Direct writes are only for tracking a held workbook or dismissing a conflict.
-- Established Sales history and the dedicated rules queue are not altered.
create policy ranker_conflict_intake_only on public.report_imports as restrictive
 for insert to authenticated with check (
  report_type='rsc_ranker' and status='pending' and uploaded_by=(select auth.uid())
  and extracted_data @> '{"review_required":true}'::jsonb
  and extracted_data->>'sha256' ~ '^[0-9a-f]{64}$'
  and storage_path ~ ('^'||(select auth.uid())::text||'/intake/'||(extracted_data->>'sha256')||'[.]xls[xm]$')
 );
create policy ranker_dismiss_conflict_only on public.report_imports as restrictive
 for update to authenticated using (status in ('pending','reviewed'))
 with check (status='rejected');
create policy preserve_report_intake_history on public.report_imports as restrictive
 for delete to authenticated using(false);
revoke update on public.report_imports from authenticated;
revoke update(period_start,period_end,extracted_data,report_type,original_filename,storage_path,uploaded_by,created_at,id)
 on public.report_imports from authenticated;
grant update(status) on public.report_imports to authenticated;

create function elevate_private.post_verified_ranker(p_name text,p_digest text,p_start date,p_end date,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
 actor uuid := auth.uid();
 today date := (now() at time zone 'America/New_York')::date;
 ext text;
 object_path text;
 previous public.report_imports%rowtype;
 report_id uuid;
 row_data jsonb;
 k text;
 v jsonb;
 seen text[] := array[]::text[];
 uid text;
 rates_found integer := 0;
 metadata jsonb;
begin
 if actor is null or not coalesce(public.is_team_admin(),false) then
  raise exception 'Management sign-in required' using errcode='42501';
 end if;
 ext:=substring(lower(coalesce(p_name,'')) from '[.](xlsx|xlsm)$');
 if ext is null or char_length(p_name) not between 1 and 180 or p_digest is null or p_digest !~ '^[0-9a-f]{64}$'
 then raise exception 'Choose an original Ranker workbook' using errcode='22023'; end if;
 object_path:=actor::text||'/intake/'||p_digest||'.'||ext;
 if not exists(select 1 from storage.objects where bucket_id='management-report-files' and name=object_path)
 then raise exception 'The original workbook was not saved privately' using errcode='55000'; end if;

 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('elevate-ranker-post'));
 select * into previous from public.report_imports where report_type='rsc_ranker' and extracted_data->>'sha256'=p_digest for update;
 if found and previous.status='approved' then
  return jsonb_build_object('status','duplicate','report_id',previous.id,'period_end',previous.period_end);
 end if;
 if previous.status='rejected' then
  raise exception 'This exact workbook was dismissed. Upload a corrected export.' using errcode='22023';
 end if;
 if p_start is null or p_end is null or p_start<>date_trunc('month',today::timestamp)::date or p_end not between p_start and today
 then raise exception 'Ranker dates must cover this month through today or earlier' using errcode='22023'; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' then
  raise exception 'Ranker has no verified rep rows' using errcode='22023';
 end if;
 if jsonb_array_length(p_rows) not between 1 and 60 or octet_length(p_rows::text)>90000 then
  raise exception 'Unexpected Ranker rep row count or size' using errcode='22023';
 end if;
 if exists(select 1 from public.report_imports where report_type='rsc_ranker' and status='approved' and period_start=p_start and period_end=p_end) then
  raise exception 'Another workbook already posted for those dates. Existing figures were not changed.' using errcode='22023';
 end if;

 for row_data in select value from jsonb_array_elements(p_rows) loop
  uid:=row_data->>'uid';
  if jsonb_typeof(row_data) is distinct from 'object' or uid is null or uid !~ '^[A-Z0-9]{4,20}$' or uid=any(seen)
  then raise exception 'A Ranker rep row has a missing, invalid, or repeated AT&T UID' using errcode='22023'; end if;
  seen:=array_append(seen,uid);
  if jsonb_typeof(row_data->'rates') is distinct from 'object'
     or jsonb_typeof(row_data->'bonus_actuals') is distinct from 'object'
     or jsonb_typeof(row_data->'bonus_home_store_confirmed') is distinct from 'boolean'
     or (row_data ? 'name' and coalesce(char_length(row_data->>'name'),0)>180)
     or (row_data ? 'tier' and coalesce(char_length(row_data->>'tier'),0)>40)
  then raise exception 'Ranker data could not be verified' using errcode='22023'; end if;
  for k,v in select * from jsonb_each(row_data->'rates') loop
   if k not in ('csat','protAdv','htpAr','nextUp') then
    raise exception 'Unexpected Ranker rate' using errcode='22023';
   end if;
   if v='null'::jsonb then continue; end if;
   if jsonb_typeof(v) is distinct from 'number' or (v#>>'{}')::numeric not between 0 and 100
   then raise exception 'A Ranker rate is not a usable number' using errcode='22023'; end if;
   rates_found:=rates_found+1;
  end loop;
  for k,v in select * from jsonb_each(row_data->'bonus_actuals') loop
   if k not in ('Apo','Voice','Internet','Opp','Cru','Protection','Next','Events','Fn','Htp')
      or jsonb_typeof(v) is distinct from 'number' or abs((v#>>'{}')::numeric)>10000000
      or (k<>'Apo' and (v#>>'{}')::numeric<0)
   then raise exception 'A Ranker bonus figure is not a usable number' using errcode='22023'; end if;
  end loop;
 end loop;
 if rates_found=0 then raise exception 'The workbook has no verified current-month rates' using errcode='22023'; end if;

 metadata:=jsonb_build_object('sha256',p_digest,'original_file_stored',true,'ranker_rows',p_rows,
  'detected_dates',jsonb_build_array(p_start,p_end),'metrics_verified',true,'period_manually_verified',true,
  'verification_method','automatic','ranker_rate_version',1,'bonus_actual_version',1);
 if previous.id is not null then
  update public.report_imports set status='approved',period_start=p_start,period_end=p_end,
   extracted_data=metadata,storage_path=object_path,uploaded_by=actor,original_filename=p_name
   where id=previous.id and status in ('pending','reviewed') returning id into report_id;
  if not found then raise exception 'The held workbook changed. Refresh Reports and try again.' using errcode='55000'; end if;
 else
  insert into public.report_imports(report_type,period_start,period_end,original_filename,storage_path,status,extracted_data,uploaded_by)
  values('rsc_ranker',p_start,p_end,p_name,object_path,'approved',metadata,actor) returning id into report_id;
 end if;
 return jsonb_build_object('status','posted','report_id',report_id,'period_end',p_end);
exception when exclusion_violation or unique_violation then
 raise exception 'These workbook dates conflict with an existing report. Existing figures were not changed.' using errcode='22023';
end;
$$;
revoke all on function elevate_private.post_verified_ranker(text,text,date,date,jsonb) from public,anon,authenticated;
grant execute on function elevate_private.post_verified_ranker(text,text,date,date,jsonb) to authenticated;
create function public.post_verified_ranker(p_name text,p_digest text,p_start date,p_end date,p_rows jsonb)
returns jsonb language sql security invoker set search_path=''
as $$ select elevate_private.post_verified_ranker(p_name,p_digest,p_start,p_end,p_rows); $$;
revoke all on function public.post_verified_ranker(text,text,date,date,jsonb) from public,anon,authenticated;
grant execute on function public.post_verified_ranker(text,text,date,date,jsonb) to authenticated;
