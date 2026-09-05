begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

do $preflight$
begin
  if pg_catalog.to_regclass('app.role_brain_change_sets') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint
      where conrelid = 'app.role_brain_change_sets'::pg_catalog.regclass
        and conname = 'role_brain_change_sets_tuple_key'
    ) then
    raise exception using errcode = '23514',
      message = 'Role Brain diff attempt-lineage prerequisites are unavailable.';
  end if;
end
$preflight$;

alter table app.role_brain_change_sets
  add column attempt_number integer not null default 1,
  add column predecessor_change_set_id uuid;

alter table app.role_brain_change_sets
  drop constraint role_brain_change_sets_tuple_key,
  add constraint role_brain_change_sets_attempt_check check (
    (attempt_number = 1 and predecessor_change_set_id is null)
    or (attempt_number between 2 and 6
      and predecessor_change_set_id is not null)
  ),
  add constraint role_brain_change_sets_attempt_key unique (
    role_brain_id, transcript_id, base_version_id, attempt_number
  ),
  add constraint role_brain_change_sets_predecessor_key
    unique (predecessor_change_set_id),
  add constraint role_brain_change_sets_predecessor_fkey
    foreign key (predecessor_change_set_id)
    references app.role_brain_change_sets (id) on delete restrict;

create unique index role_brain_change_sets_one_active_attempt
on app.role_brain_change_sets (role_brain_id, transcript_id, base_version_id)
where status in ('pending', 'processing');

create function private.enforce_role_brain_diff_lineage()
returns trigger
language plpgsql
volatile
set search_path = ''
as $function$
declare
  predecessor app.role_brain_change_sets%rowtype;
begin
  if tg_op = 'UPDATE' then
    if new.attempt_number is distinct from old.attempt_number
      or new.predecessor_change_set_id
        is distinct from old.predecessor_change_set_id then
      raise exception using errcode = '55000',
        message = 'Role Brain diff attempt lineage is immutable.';
    end if;
    return new;
  end if;
  if new.attempt_number = 1 then return new; end if;
  select set_row.* into predecessor
  from app.role_brain_change_sets as set_row
  where set_row.id = new.predecessor_change_set_id for key share;
  if predecessor.id is null
    or predecessor.role_brain_id is distinct from new.role_brain_id
    or predecessor.transcript_id is distinct from new.transcript_id
    or predecessor.base_version_id is distinct from new.base_version_id
    or predecessor.attempt_number + 1 is distinct from new.attempt_number
    or predecessor.status not in ('failed', 'dead_lettered') then
    raise exception using errcode = '23514',
      message = 'Role Brain diff successor lineage is invalid.';
  end if;
  return new;
end
$function$;

create trigger role_brain_change_sets_lineage_guard
before insert or update on app.role_brain_change_sets
for each row execute function private.enforce_role_brain_diff_lineage();

revoke all privileges on function private.enforce_role_brain_diff_lineage()
from public, anon, authenticated, service_role, authenticator,
  provena_web, provena_worker, provena_backup;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904120000', '20260904110000', null);

reset search_path;
reset role;
commit;
