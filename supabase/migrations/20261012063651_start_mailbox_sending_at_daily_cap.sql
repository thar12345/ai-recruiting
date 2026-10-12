begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- Existing ledger snapshots preserve the allowance already authorized for a day.
-- Newly planned days start at the full cap; provider evidence can still lower it.
update app.sending_policy
set ramp_start = 30,
    updated_at = pg_catalog.clock_timestamp()
where id;

do $check$
begin
  if not exists (
    select 1 from app.sending_policy
    where id and ramp_start = 30 and inbox_daily_send_cap = 30
  ) then
    raise exception 'The starting mailbox allowance requires a daily cap of 30';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261012063651', '20261010000000', null);

reset search_path;
reset role;

commit;
