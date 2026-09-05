begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- Approving a Role Brain asks for the first draft
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-27, `architecture.md` §4.2. A CPL who approves a Role Brain wants
-- copy; asking for it afterwards from the browser is a second step that can be
-- lost, so the request is written in the approval's own transaction and the
-- two commit or neither does.
--
-- The seam into A2 is one call, agreed with that lane's owner on 2026-09-04.
-- Everything the campaign knows lives on this side of it, in
-- `private.request_campaign_copy_draft_for_role`: which shape to ask for,
-- which key makes a repeated approval one request, and when not to ask at all.
-- `private.approve_role_brain` is otherwise replaced with itself.
--
-- The outcome is deliberately discarded at the seam. Approval reports whether
-- the Brain was approved and nothing else -- a Company still being researched
-- must not turn an approval into a refusal -- so what the drafting request
-- decided is read back off the state the card already loads, not returned
-- through A2's contract.

-- ---------------------------------------------------------------------------
-- The request the approval makes
-- ---------------------------------------------------------------------------

-- Owned by the campaign-copy slice. It contacts no provider and raises nothing
-- of its own: every refusal `private.request_campaign_copy_draft` names is
-- returned as text and, at the seam, thrown away. A genuine failure -- a
-- constraint, a serialisation error -- is left to propagate, which rolls the
-- approval back rather than committing an approval whose draft was lost.
create function private.request_campaign_copy_draft_for_role(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_correlation_id uuid
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  approved_version_id uuid;
  request_outcome text;
begin
  -- The approved version is the idempotency key, so approving the same Brain
  -- twice asks for one draft: the second call finds the completed record and
  -- replays it. It is read here rather than passed in, so the seam carries
  -- only what `approve_role_brain` already has in its own signature.
  select brain_row.latest_approved_version_id into approved_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;

  if approved_version_id is null then
    return 'role_brain_not_approved';
  end if;

  -- Copy that exists is never redrafted without being asked for. A Role that
  -- already has a sequence -- drafted, written by hand, or restored -- keeps
  -- it, and re-approving its Brain still succeeds; PRD V1-OUT-39 is where
  -- rewriting copy is asked for, and it states a reason first.
  if exists (
    select 1
    from app.campaigns as campaign_row
    join app.campaign_steps as step_row
      on step_row.campaign_version_id = campaign_row.current_version_id
    where campaign_row.role_id = p_role_id
  ) then
    return 'sequence_exists';
  end if;

  -- `architecture.md` §2's default anatomy: three emails over the first week.
  -- The manual path asks the CPL for the shape; this one has nobody to ask, so
  -- the opening move is stated here and edited afterwards like any other copy.
  select result_row.outcome into request_outcome
  from private.request_campaign_copy_draft(
    p_actor_member_id,
    p_actor_auth_user_id,
    p_role_id,
    'sequence',
    null::uuid,
    null::smallint,
    '[0, 3, 7]'::jsonb,
    'auto',
    null::jsonb,
    null::text,
    null::text,
    approved_version_id,
    p_correlation_id
  ) as result_row;

  return request_outcome;
end
$function$;

-- ---------------------------------------------------------------------------
-- The A2 approval, replaced with itself plus that one call
-- ---------------------------------------------------------------------------

-- `20260902170007:438-597`, verbatim, with a single `perform` added after the
-- audit. Replaced rather than altered so the grants A2 made survive; the
-- signature, the outcomes, the lock arithmetic and the audit are untouched.
create or replace function private.approve_role_brain(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  approved_version_id uuid,
  version_number integer,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  brain_record app.role_brains%rowtype;
  version_record app.role_brain_versions%rowtype;
  sections text[] := array[
    'must_have', 'nice_to_have', 'anti_pattern', 'target_company',
    'target_background', 'salary_band', 'location_rule', 'seniority',
    'selling_point'
  ]::text[];
begin
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, false;
    return;
  end if;

  select brain_row.* into brain_record
  from app.role_brains as brain_row
  join app.roles as role_row on role_row.id = brain_row.role_id
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.archived_at is null
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
  for update of brain_row;
  if brain_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer, false;
    return;
  end if;

  select version_row.* into version_record
  from app.role_brain_versions as version_row
  where version_row.id = p_expected_current_version_id
    and version_row.role_brain_id = brain_record.id;

  if brain_record.current_version_id = p_expected_current_version_id
    and brain_record.latest_approved_version_id = p_expected_current_version_id
    and exists (
      select 1 from app.role_brain_approvals as approval_row
      where approval_row.role_brain_version_id = p_expected_current_version_id
    ) then
    return query select 'replayed'::text, version_record.id,
      version_record.version_number, true;
    return;
  end if;

  if p_expected_lock_version is null or p_expected_lock_version < 0
    or p_expected_current_version_id is null or p_correlation_id is null
    or brain_record.current_version_id is distinct from p_expected_current_version_id
    or brain_record.lock_version is distinct from p_expected_lock_version then
    return query select 'stale'::text, null::uuid, null::integer, false;
    return;
  end if;

  if version_record.id is null
    or pg_catalog.jsonb_typeof(version_record.section_coverage_json) <> 'object'
    or (select pg_catalog.count(*)
      from pg_catalog.jsonb_object_keys(version_record.section_coverage_json)) <> 9
    or exists (
      select 1
      from pg_catalog.jsonb_object_keys(version_record.section_coverage_json) as key(value)
      where not key.value = any (sections)
        or version_record.section_coverage_json ->> key.value
          not in ('covered', 'not_covered')
    ) or exists (
      select 1 from pg_catalog.unnest(sections) as section(value)
      where not (version_record.section_coverage_json ? section.value)
        or (
          version_record.section_coverage_json ->> section.value = 'covered'
          and not exists (
            select 1 from app.role_brain_items as item_row
            where item_row.role_brain_version_id = version_record.id
              and item_row.section = section.value
          )
        ) or (
          version_record.section_coverage_json ->> section.value = 'not_covered'
          and exists (
            select 1 from app.role_brain_items as item_row
            where item_row.role_brain_version_id = version_record.id
              and item_row.section = section.value
          )
        )
    ) or exists (
      select 1 from app.role_brain_items as item_row
      where item_row.role_brain_version_id = version_record.id
        and (
          (item_row.origin_kind = 'ai_extracted' and not exists (
            select 1 from app.role_brain_item_evidence as evidence_row
            where evidence_row.role_brain_item_id = item_row.id
          ))
          or (item_row.origin_kind = 'human_authored' and (
            item_row.created_by_member_id is null
            or (
              not exists (
                select 1 from app.role_brain_item_evidence as evidence_row
                where evidence_row.role_brain_item_id = item_row.id
              )
              and pg_catalog.btrim(coalesce(item_row.evidence_exemption_reason, '')) = ''
            )
          ))
        )
    ) then
    return query select 'invalid_version'::text, null::uuid, null::integer, false;
    return;
  end if;

  insert into app.role_brain_approvals (
    role_brain_version_id, approved_by_member_id, approved_at
  ) values (
    version_record.id, actor_record.id, pg_catalog.transaction_timestamp()
  );

  update app.role_brains as brain_row
  set latest_approved_version_id = version_record.id,
    lock_version = brain_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where brain_row.id = brain_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'role_brain.approved', 'role_brain_version', version_record.id,
    'member'::app.actor_kind, actor_record.id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleBrainId', brain_record.id,
      'versionId', version_record.id,
      'versionNumber', version_record.version_number
    ),
    pg_catalog.transaction_timestamp()
  );

  perform private.request_campaign_copy_draft_for_role(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_correlation_id
  );

  return query select 'approved'::text, version_record.id,
    version_record.version_number, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- What the card may say about a draft that was never asked for
-- ---------------------------------------------------------------------------

-- Replaced rather than altered: the returned row gains a column, and
-- `create or replace` cannot change a function's result type.
drop function private.load_campaign_copy_draft_state(uuid, uuid, uuid);

-- The card's read of the latest draft, plus the one fact that explains a Role
-- whose approval asked for a draft and got none.
--
-- PRD E5: a Company whose Brain is still being researched blocks drafting with
-- a wait rather than a thin draft, so approving that Role's Brain writes no
-- request and the card would otherwise read as though nobody had tried. It is
-- answered at read time rather than stored, because research that has since
-- finished must stop the card saying it is still waiting.
create function private.load_campaign_copy_draft_state(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  draft_id uuid,
  status text,
  error_code text,
  scope text,
  base_step_position smallint,
  trigger_kind text,
  created_at timestamptz,
  completed_at timestamptz,
  produced_version_id uuid,
  role_brain_version_number integer,
  company_brain_version_number integer,
  job_description_version_number integer,
  company_brain_pending boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  brain_pending boolean;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text,
      null::text, null::text, null::smallint, null::text, null::timestamptz,
      null::timestamptz, null::uuid, null::integer, null::integer,
      null::integer, null::boolean;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.status <> 'archived'::app.role_status
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::text,
      null::text, null::text, null::smallint, null::text, null::timestamptz,
      null::timestamptz, null::uuid, null::integer, null::integer,
      null::integer, null::boolean;
    return;
  end if;

  -- The same fact `request_campaign_copy_draft` refuses on, read the same way:
  -- a Company with no Brain root, and one whose root has no current version,
  -- are both a Brain nobody can draft from yet.
  brain_pending := not exists (
    select 1
    from app.company_brains as brain_row
    where brain_row.company_id = role_record.company_id
      and brain_row.current_version_id is not null
  );

  -- A Role nothing has ever drafted answers `loaded` with an empty draft rather
  -- than a refusal: having no draft is a state the card draws.
  return query
  select
    'loaded'::text,
    draft_row.id,
    draft_row.status,
    draft_row.error_code,
    draft_row.scope,
    draft_row.base_step_position,
    draft_row.trigger_kind,
    draft_row.created_at,
    draft_row.completed_at,
    draft_row.produced_version_id,
    role_version_row.version_number,
    company_version_row.version_number,
    jd_row.version_number,
    brain_pending
  from (select 1) as anchor
  left join lateral (
    select latest_row.*
    from app.campaign_copy_drafts as latest_row
    where latest_row.role_id = role_record.id
    order by latest_row.created_at desc, latest_row.id desc
    limit 1
  ) as draft_row on true
  left join app.role_brain_versions as role_version_row
    on role_version_row.id = draft_row.role_brain_version_id
  left join app.company_brain_versions as company_version_row
    on company_version_row.id = draft_row.company_brain_version_id
  left join app.job_description_versions as jd_row
    on jd_row.id = draft_row.job_description_version_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

-- The request is reachable only from inside `approve_role_brain`, which runs as
-- this function's own owner. No runtime role receives it: the browser asks for
-- a draft through `request_campaign_copy_draft`, which takes the shape and the
-- reason a CPL chose.
revoke all privileges on function
  private.request_campaign_copy_draft_for_role(uuid, uuid, uuid, uuid),
  private.load_campaign_copy_draft_state(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_campaign_copy_draft_state(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904150000', '20260827114317', null);

reset search_path;
reset role;

commit;
