-- Isolated from active rules and actual payout records. The originating
-- Management-only bucket retains the original; no public attachment URL.
create table public.payout_rule_review_queue (
 id uuid primary key default gen_random_uuid(),
 kind text not null check (kind in ('commission','bonus')),
 document_sha256 text not null check (document_sha256 ~ '^[0-9a-f]{64}$'),
 original_filename text not null check (char_length(original_filename) between 1 and 180),
 storage_path text not null,
 reason text not null check (char_length(reason) between 1 and 400),
 extracted_text text check (char_length(extracted_text)<=18000),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default clock_timestamp(),
 status text not null default 'pending' check (status in ('pending','resolved')),
 unique (kind,document_sha256),
 check (storage_path=created_by::text||'/plans/'||document_sha256||'.pdf')
);
create index payout_rule_review_pending on public.payout_rule_review_queue(created_at)
 where status='pending';
alter table public.payout_rule_review_queue enable row level security;
revoke all on public.payout_rule_review_queue from public,anon,authenticated;
grant select on public.payout_rule_review_queue to authenticated;
grant insert (kind,document_sha256,original_filename,storage_path,reason,extracted_text)
 on public.payout_rule_review_queue to authenticated;
create policy payout_rule_review_admin_read
 on public.payout_rule_review_queue for select to authenticated
 using ((select public.is_team_admin()));
create policy payout_rule_review_admin_submit
 on public.payout_rule_review_queue for insert to authenticated
 with check ((select public.is_team_admin()) and created_by=(select auth.uid()) and status='pending');
