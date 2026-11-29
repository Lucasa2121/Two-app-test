-- Append to the reviewed-estimates fixture transaction before rollback.
set local role authenticated;
select set_config('request.jwt.claim.sub',manager::text,true) from qa_ids;
select public.admin_set_uploads(true);
select set_config('request.jwt.claim.sub',employee::text,true) from qa_ids;
insert into public.shift_submissions(report_end,shift_number,actuals) values(current_date-1,1,'{"VGA":1,"UP":2,"FN":0,"CRU":0,"INT":0,"OPPS":3,"EVENTS":0}');
select set_config('request.jwt.claim.sub',colleague::text,true) from qa_ids;
do $$begin if exists(select 1 from public.shift_submissions) then raise exception 'Private submission visible';end if;end$$;
select set_config('request.jwt.claim.sub',manager::text,true) from qa_ids;
update public.shift_submissions set status='approved' where employee_id=(select employee from qa_ids);
select set_config('request.jwt.claim.sub',employee::text,true) from qa_ids;
do $$begin if not exists(select 1 from public.shift_submissions where status='approved') then raise exception 'Review missing';end if;end$$;
reset role;
