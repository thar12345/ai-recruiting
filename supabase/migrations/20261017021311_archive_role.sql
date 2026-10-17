begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- Additive: a nullable column, a web-only door, a locked Role read in
-- add_role_sending_mailbox, Role Brain reads that now also answer for an
-- archived Role, and two worker loaders with trailing columns. A worker that
-- predates the loaders still reads its columns, so the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261017021311', '20261014222656', null);

alter table app.sending_inboxes add column released_at timestamptz;

comment on column app.sending_inboxes.released_at is
  'When archiving its Role released this mailbox from that Role. Null while the Role still holds it. The mailbox keeps its setup, address, history and warm-up. Only Role archive sets it; a later reuse feature will clear it when it gives the mailbox to another Role.';

-- Mailbox creation must observe a concurrent archive. The Role row was read
-- without a lock, so an add could commit a live mailbox after the archive had
-- released the Role's mailboxes. FOR SHARE conflicts with the archive's
-- FOR NO KEY UPDATE, so one of the two always runs wholly before the other.
do $patch_add_mailbox_role_lock$
declare
  definition text;
  before_text text;
  after_text text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.add_role_sending_mailbox(uuid, uuid, uuid, extensions.citext, text, text, text, text, uuid)'::pg_catalog.regprocedure);
  before_text := $before$  -- An archived Role has stopped sending, and its domain stays attached only
  -- so that un-archiving restores it; it is not a Role a mailbox can be added
  -- to, so it is reported as absent rather than as a domain problem.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
$before$;
  after_text := $after$  -- An archived Role has stopped sending and released its mailboxes, so it is
  -- not a Role a mailbox can be added to; it is reported as absent rather than
  -- as a domain problem. The share lock makes a concurrent archive either
  -- finish first, so this refuses, or wait until this mailbox is committed,
  -- so the archive releases it.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id
  for share;
$after$;
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, before_text, '')))
    / pg_catalog.length(before_text) <> 1 then
    raise exception 'The mailbox Role read must match exactly once.';
  end if;
  execute pg_catalog.replace(definition, before_text, after_text);
end
$patch_add_mailbox_role_lock$;

-- An archived Role stays readable: its Overview still renders, with the
-- Archived badge. Every door that changes a Role Brain keeps refusing an
-- archived Role; only these reads stop filtering on it: the workspace, diff
-- workspace, approval, generation state (through its original body) and diff
-- recovery state.
do $patch_role_brain_reads$
declare
  target record;
  definition text;
  filter_text constant text := 'role_row.archived_at is null';
  occurrences integer;
  patched text;
begin
  for target in
    select * from (values
      ('private.load_role_brain_workspace(uuid, uuid, uuid)', 2),
      ('private.load_role_brain_diff_workspace(uuid, uuid, uuid)', 1),
      ('private.load_role_brain_approval(uuid, uuid, uuid)', 1),
      ('private.load_role_brain_generation_state_legacy_20260902150000(uuid, uuid, uuid)', 2),
      ('private.load_role_brain_diff_recovery_state(uuid, uuid, uuid)', 1)
    ) as reads(signature, expected_count)
  loop
    definition := pg_catalog.pg_get_functiondef(target.signature::pg_catalog.regprocedure);
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, filter_text, '')))
      / pg_catalog.length(filter_text);
    if occurrences <> target.expected_count then
      raise exception 'A Role Brain read has an unexpected number of Role filters.';
    end if;
    patched := pg_catalog.regexp_replace(
      definition, '[[:space:]]+and role_row\.archived_at is null', '', 'g');
    if pg_catalog.strpos(patched, filter_text) <> 0 then
      raise exception 'A Role Brain read still filters on the Role archive.';
    end if;
    execute patched;
  end loop;
end
$patch_role_brain_reads$;

-- A provisioning order queued before an archive must not be bought afterwards.
-- The worker reads these loaders before any provider call, so they report
-- whether the Role was archived and whether each mailbox was released. The new
-- columns are last and the old ones keep their names, so a worker that selects
-- the old columns still reads them.
drop function private.load_role_sending_intent(uuid);

create function private.load_role_sending_intent(p_sending_domain_id uuid)
returns table (
  sending_domain_id uuid,
  company_id uuid,
  role_id uuid,
  domain_name text,
  domain_status text,
  failure_code text,
  mailbox_id uuid,
  local_part text,
  email text,
  first_name text,
  last_name text,
  mailbox_warmup_status text,
  mailbox_released boolean,
  role_archived boolean
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    domain_row.id,
    domain_row.company_id,
    domain_row.role_id,
    domain_row.domain_name::text,
    domain_row.status::text,
    domain_row.failure_code,
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.warmup_status::text,
    case when inbox_row.id is null then null
      else inbox_row.released_at is not null end,
    role_row.status = 'archived'::app.role_status
  from app.sending_domains as domain_row
  join app.roles as role_row on role_row.id = domain_row.role_id
  left join app.sending_inboxes as inbox_row
    on inbox_row.sending_domain_id = domain_row.id
    and inbox_row.retired_at is null
  where domain_row.id = p_sending_domain_id
  order by inbox_row.local_part collate pg_catalog."C", inbox_row.id
$function$;

drop function private.load_role_sending_mailbox_intent(uuid);

create function private.load_role_sending_mailbox_intent(p_sending_inbox_id uuid)
returns table (
  sending_domain_id uuid,
  company_id uuid,
  role_id uuid,
  domain_name text,
  domain_status text,
  failure_code text,
  mailbox_id uuid,
  local_part text,
  email text,
  first_name text,
  last_name text,
  mailbox_warmup_status text,
  mailbox_released boolean,
  role_archived boolean
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    domain_row.id,
    domain_row.company_id,
    domain_row.role_id,
    domain_row.domain_name::text,
    domain_row.status::text,
    domain_row.failure_code,
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.warmup_status::text,
    inbox_row.released_at is not null,
    role_row.status = 'archived'::app.role_status
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  join app.roles as role_row on role_row.id = domain_row.role_id
  where inbox_row.id = p_sending_inbox_id
$function$;

revoke all privileges on function
  private.load_role_sending_intent(uuid),
  private.load_role_sending_mailbox_intent(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_release_operator,
  provena_backup;
grant execute on function
  private.load_role_sending_intent(uuid),
  private.load_role_sending_mailbox_intent(uuid)
to provena_worker;

comment on function private.load_role_sending_intent(uuid) is
  'Worker-only read of a sending setup order: the domain, its live mailboxes, whether each was released and whether the Role was archived. The worker refuses to order for an archived Role.';
comment on function private.load_role_sending_mailbox_intent(uuid) is
  'Worker-only read of one mailbox order with its domain, whether the mailbox was released and whether the Role was archived. The worker refuses to order for an archived Role.';

create function private.archive_role(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_correlation_id uuid
)
returns table (outcome text, released_inbox_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  released_count integer;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  perform 1
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if not found then
    return query select 'actor_forbidden'::text, 0;
    return;
  end if;

  if p_role_id is null or p_correlation_id is null then
    return query select 'invalid_request'::text, 0;
    return;
  end if;

  -- The Role is locked first and the Company is never locked: the Role Brain
  -- workers lock the Role and then its Company, and this door never reads the
  -- Company row.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id
  for no key update;
  if role_record.id is null then
    return query select 'not_found'::text, 0;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'already_archived'::text, 0;
    return;
  end if;

  perform 1 from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id
  for update;

  -- A claimed or ambiguous intro may already have reached the provider, so the
  -- archive waits for it to settle. The trigger on app.roles refuses the same
  -- case by raising; reporting it here keeps a refusal from being an exception.
  if exists (
    select 1
    from app.triage_reply_sends as send_row
    where send_row.role_id = p_role_id
      and send_row.is_intro
      and send_row.status in ('claimed', 'ambiguous')
  ) then
    return query select 'intro_send_in_flight'::text, 0;
    return;
  end if;

  -- Outreach that is still being prepared or can still send blocks the
  -- archive. A LinkedIn-only member and an email member on a campaign that has
  -- not launched hold no pending send.
  if exists (
    select 1
    from app.campaign_memberships as membership_row
    join app.campaigns as campaign_row on campaign_row.id = membership_row.campaign_id
    where campaign_row.role_id = p_role_id
      and (
        membership_row.status = 'pending_enrichment'::app.campaign_member_status
        or (
          membership_row.status in (
            'email_eligible'::app.campaign_member_status,
            'enrolled'::app.campaign_member_status
          )
          and campaign_row.status in (
            'launched'::app.campaign_status,
            'paused'::app.campaign_status
          )
        )
      )
  ) then
    return query select 'outreach_in_flight'::text, 0;
    return;
  end if;

  with released as (
    update app.sending_inboxes as inbox_row
    set released_at = now_value,
        updated_at = now_value
    from app.sending_domains as domain_row
    where domain_row.id = inbox_row.sending_domain_id
      and domain_row.role_id = p_role_id
      and domain_row.retired_at is null
      and inbox_row.retired_at is null
      and inbox_row.released_at is null
    returning inbox_row.id
  )
  select pg_catalog.count(*)::integer into released_count from released;

  update app.roles as role_row
  set status = 'archived'::app.role_status,
      archived_at = now_value,
      updated_at = now_value,
      lock_version = role_row.lock_version + 1
  where role_row.id = p_role_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'role.archived', 'role', p_role_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('status', role_record.status::text),
    pg_catalog.jsonb_build_object(
      'status', 'archived',
      'releasedInboxCount', released_count),
    now_value
  );

  return query select 'archived'::text, released_count;
end
$function$;

revoke all privileges on function private.archive_role(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_release_operator,
  provena_backup;
grant execute on function private.archive_role(uuid, uuid, uuid, uuid)
to provena_web;

comment on function private.archive_role(uuid, uuid, uuid, uuid) is
  'PRO-455. Active-Member command that archives a Role: releases its live mailboxes by setting released_at, archives its campaign through the existing Role archive trigger, and writes one role.archived audit row. Refuses with outreach_in_flight or intro_send_in_flight, and reports a repeat as already_archived. Closed outcomes: archived, already_archived, outreach_in_flight, intro_send_in_flight, not_found, invalid_request, actor_forbidden. Web only.';

do $check$
begin
  if not exists (
    select 1
    from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.sending_inboxes'::pg_catalog.regclass
      and attribute_row.attname = 'released_at'
      and not attribute_row.attisdropped
  ) then
    raise exception 'app.sending_inboxes.released_at is missing.';
  end if;

  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.add_role_sending_mailbox(uuid, uuid, uuid, extensions.citext, text, text, text, text, uuid)'::pg_catalog.regprocedure),
    'for share') = 0
  then
    raise exception 'The mailbox Role read is not locked.';
  end if;

  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_role_brain_workspace(uuid, uuid, uuid)'::pg_catalog.regprocedure),
      'role_row.archived_at is null') <> 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_role_brain_diff_workspace(uuid, uuid, uuid)'::pg_catalog.regprocedure),
      'role_row.archived_at is null') <> 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_role_brain_approval(uuid, uuid, uuid)'::pg_catalog.regprocedure),
      'role_row.archived_at is null') <> 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_role_brain_generation_state_legacy_20260902150000(uuid, uuid, uuid)'::pg_catalog.regprocedure),
      'role_row.archived_at is null') <> 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_role_brain_diff_recovery_state(uuid, uuid, uuid)'::pg_catalog.regprocedure),
      'role_row.archived_at is null') <> 0
  then
    raise exception 'A Role Brain read still refuses an archived Role.';
  end if;

  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_role_sending_intent(uuid)'::pg_catalog.regprocedure),
      'role_archived boolean') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_role_sending_mailbox_intent(uuid)'::pg_catalog.regprocedure),
      'role_archived boolean') = 0
  then
    raise exception 'A provisioning loader does not report the Role archive.';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_proc as function_row
    where function_row.oid = 'private.archive_role(uuid, uuid, uuid, uuid)'::pg_catalog.regprocedure
      and function_row.prosecdef
  ) then
    raise exception 'private.archive_role must be a security definer function.';
  end if;
end
$check$;

reset search_path;
reset role;

commit;
