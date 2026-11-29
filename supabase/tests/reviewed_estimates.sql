-- Run inside a rollback-only transaction on the isolated test project.
create temp table qa_ids as select gen_random_uuid() as manager, gen_random_uuid() as employee, gen_random_uuid() as colleague, gen_random_uuid() as report, gen_random_uuid() as plan;
grant select on qa_ids to authenticated;
insert into auth.users(id) select manager from qa_ids union all select employee from qa_ids union all select colleague from qa_ids;
insert into public.team_profiles(user_id,full_name,att_uid,role,active)
 select manager,'Fixture Manager','ZZ901A','admin',true from qa_ids union all
 select employee,'Fixture Employee','ZZ902B','employee',true from qa_ids union all
 select colleague,'Fixture Colleague','ZZ903C','employee',true from qa_ids;
set local role authenticated;
select set_config('request.jwt.claim.sub',manager::text,true) from qa_ids;
insert into public.report_imports(id,report_type,original_filename,uploaded_by,status,period_start,period_end,extracted_data)
 select report,'commission','fixture.pdf',manager,'approved','2097-11-01','2097-11-08','{"metrics_verified":true}' from qa_ids;
insert into public.payout_plans(id,plan_type,effective_from,original_filename,uploaded_by,status)
 select plan,'commission','2097-11-01','fixture.pdf',manager,'pending' from qa_ids;
update public.payout_plans set status='approved',extracted_rules='{"rules":{"reviewed_terms":"fixture"},"review_note":"fixture"}' where id=(select plan from qa_ids);
insert into public.estimate_publications(employee_id,kind,report_id,plan_id,period_start,period_end,amount)
 select employee,'commission',report,plan,'2097-11-01','2097-11-08',12.34 from qa_ids;
select set_config('request.jwt.claim.sub',employee::text,true) from qa_ids;
do $$begin
 if (select count(*) from public.estimate_publications where amount=12.34)<>1 then raise exception 'Employee estimate missing'; end if;
 perform public.log_my_shift();perform public.log_my_shift();
 if (select count(*) from public.shift_logs where employee_id=auth.uid() and state='active')<>1 then raise exception 'Duplicate shift';end if;
 if not public.undo_my_shift() or public.undo_my_shift() then raise exception 'Shift undo failed';end if;
 if exists(select 1 from public.payout_plans) then raise exception 'Private plan visible'; end if;
end$$;
select set_config('request.jwt.claim.sub',colleague::text,true) from qa_ids;
do $$begin
 if exists(select 1 from public.estimate_publications) then raise exception 'Another employee estimate visible';end if;
end$$;
reset role;
-- Use a synthetic expired timestamp for the same fixture.
update public.shift_logs set logged_at=now()-interval '31 seconds',state='active' where employee_id=(select employee from qa_ids);
set local role authenticated;
select set_config('request.jwt.claim.sub',employee::text,true) from qa_ids;
do $$begin if public.undo_my_shift() then raise exception 'Expired undo accepted';end if;end$$;
reset role;
