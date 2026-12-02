-- Environment-specific protected IDs are configured privately by a database
-- operator. No employee or application admin can change the registry.
create table elevate_private.protected_elevate_owners (
  user_id uuid primary key references public.team_profiles(user_id) on delete restrict,
  protected_at timestamptz not null default now()
);
alter table elevate_private.protected_elevate_owners enable row level security;
revoke all on elevate_private.protected_elevate_owners from public,anon,authenticated;

create function elevate_private.keep_owner_admin() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from elevate_private.protected_elevate_owners o where o.user_id=old.user_id) then
   if tg_op='DELETE' then raise exception 'The protected owner account cannot be removed from Elevate' using errcode='42501'; end if;
   if new.user_id is distinct from old.user_id or new.role is distinct from 'admin' or new.active is distinct from true then
     raise exception 'The protected Elevate owner must stay an active admin' using errcode='42501';
   end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function elevate_private.keep_owner_admin() from public,anon,authenticated;
create trigger protect_elevate_owner_access
 before update of user_id,role,active or delete on public.team_profiles
 for each row execute function elevate_private.keep_owner_admin();
