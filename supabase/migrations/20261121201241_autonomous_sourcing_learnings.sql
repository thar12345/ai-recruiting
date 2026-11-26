begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-646. A Role keeps a short numbered list of learnings the engine reads
-- before it judges: lessons from the decisions Members made. A version holds the
-- whole list, each line with where it came from (the learning agent or a
-- Member), the line it was edited from and the review decisions it cites, and
-- up to a few decisions kept as examples. A Member reads the list and saves a
-- new one; every save writes one version and moves one pointer under a lock
-- version, so two Members editing the same list cannot overwrite each other.
-- The learning agent that writes `agent` versions, and the judge input that
-- reads them, come later. A line the Member keeps from an agent version stays an
-- agent line, a line the Member changes becomes a human line and keeps its
-- citations, and a line the Member deletes is recorded so the agent does not
-- bring it back. The learnings foreign keys the cycles and the judgements have
-- promised since the foundation are added here.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_policy_versions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_judgements') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_review_decisions') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.role_brains') is null
    or pg_catalog.to_regclass('app.role_brain_versions') is null
    or pg_catalog.to_regclass('app.ai_runs') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null then
    raise exception 'An object the autonomous sourcing learnings rely on is missing.';
  end if;
  if pg_catalog.to_regclass('app.autonomous_sourcing_learnings') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_learning_versions') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_learning_lines') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_learning_line_decisions') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_learning_examples') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_learning_dismissals') is not null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_learnings_json(uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_learnings(uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.edit_autonomous_sourcing_learnings(uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid)') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in ('learning_lines_max', 'learning_examples_max')
        and not attribute_row.attisdropped) then
    raise exception 'The autonomous sourcing learnings already exist.';
  end if;
  -- Nothing writes the column before this migration, and the new keys would
  -- refuse a value that names no version.
  if exists (
    select 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.learnings_version_id is not null
  ) or exists (
    select 1 from app.autonomous_sourcing_judgements as judgement_row
    where judgement_row.learnings_version_id is not null
  ) then
    raise exception 'A cycle or a judgement already names a learnings version.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. How long the list may be
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no
-- row trigger, so version 1 reads 15 and 10 without an update and every insert
-- that lists its own columns keeps working.
alter table app.autonomous_sourcing_policy_versions
  add column learning_lines_max smallint not null default 15,
  add column learning_examples_max smallint not null default 10,
  add constraint autonomous_sourcing_policy_versions_learning_limits_check check (
    learning_lines_max between 1 and 50 and learning_examples_max between 0 and 50);

comment on column app.autonomous_sourcing_policy_versions.learning_lines_max is
  'The most numbered learnings one Role keeps in a version, from 1 to the table ceiling of 50. The edit door refuses a longer list.';
comment on column app.autonomous_sourcing_policy_versions.learning_examples_max is
  'The most review decisions one learnings version keeps as examples for the judge, from 0 to the table ceiling of 50. Written by the learning agent, never by a Member edit.';

-- A decision is cited by id and Role together, so a line or an example can only
-- name a decision of its own Role. Ids are already unique, so this holds.
alter table app.autonomous_sourcing_review_decisions
  add constraint autonomous_sourcing_review_decisions_id_role_key unique (id, role_id);

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

-- The pointer: one row per Role, created by the first version. Its foreign key
-- to the versions is added once they exist.
create table app.autonomous_sourcing_learnings (
  role_id uuid not null,
  current_version_id uuid,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_learnings_pkey primary key (role_id),
  constraint autonomous_sourcing_learnings_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_learnings_lock_version_check check (lock_version >= 0),
  constraint autonomous_sourcing_learnings_version_check check (
    (current_version_id is null) = (lock_version = 0))
);

comment on table app.autonomous_sourcing_learnings is
  'PRO-646. One row per Role that has learnings: the version in force and a lock version every save compares and bumps. Written only by the Member edit door, and later by the learning agent''s door. The row is created by the first version, so a Role without one has no learnings. Holds no text.';
comment on column app.autonomous_sourcing_learnings.current_version_id is
  'The learnings version in force. Null only before the first version, when the lock version is 0.';
comment on column app.autonomous_sourcing_learnings.lock_version is
  'Bumped by every saved version. A save that read an older one is stale and writes nothing.';

create table app.autonomous_sourcing_learning_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  version_number integer not null,
  parent_version_id uuid,
  source text not null,
  policy_version_id uuid not null,
  role_brain_version_id uuid,
  ai_run_id uuid,
  created_by_member_id uuid,
  decisions_through_id uuid,
  decisions_through_at timestamptz,
  line_count smallint not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_learning_versions_pkey primary key (id),
  constraint autonomous_sourcing_learning_versions_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_learning_versions_number_key
    unique (role_id, version_number),
  constraint autonomous_sourcing_learning_versions_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_learning_versions_parent_fkey
    foreign key (parent_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_versions_policy_fkey
    foreign key (policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  constraint autonomous_sourcing_learning_versions_brain_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  constraint autonomous_sourcing_learning_versions_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_learning_versions_member_fkey
    foreign key (created_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_learning_versions_watermark_fkey
    foreign key (decisions_through_id, role_id)
    references app.autonomous_sourcing_review_decisions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_versions_number_check check (version_number > 0),
  constraint autonomous_sourcing_learning_versions_source_check check (
    source in ('agent', 'human_edit')),
  constraint autonomous_sourcing_learning_versions_author_check check (
    (source = 'agent' and ai_run_id is not null and created_by_member_id is null
      and role_brain_version_id is not null)
    or (source = 'human_edit' and created_by_member_id is not null and ai_run_id is null)),
  constraint autonomous_sourcing_learning_versions_watermark_pair_check check (
    (decisions_through_id is null) = (decisions_through_at is null)),
  constraint autonomous_sourcing_learning_versions_parent_check check (
    parent_version_id is distinct from id),
  constraint autonomous_sourcing_learning_versions_line_count_check check (
    line_count between 0 and 50)
);

comment on table app.autonomous_sourcing_learning_versions is
  'PRO-646. One immutable version of a Role''s learnings: written by the learning agent from a run, or by a Member who edited the list. A version records the policy version whose limits applied, the approved Role Brain version it was written against (null when the Role has none) and the newest decision the agent had read. Holds no text: the lines are in autonomous_sourcing_learning_lines.';
comment on column app.autonomous_sourcing_learning_versions.source is
  'agent for a version the learning agent wrote from an AI run, human_edit for a version a Member saved.';
comment on column app.autonomous_sourcing_learning_versions.decisions_through_id is
  'The newest review decision the agent had read when it wrote the version, with decisions_through_at. A Member edit copies both from its parent. Null until an agent version sets it.';
comment on column app.autonomous_sourcing_learning_versions.line_count is
  'How many lines the version holds, at most the policy limit in force when it was written and never more than 50.';

alter table app.autonomous_sourcing_learnings
  add constraint autonomous_sourcing_learnings_version_fkey
    foreign key (current_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict;

create table app.autonomous_sourcing_learning_lines (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  learnings_version_id uuid not null,
  ordinal smallint not null,
  stable_key text not null,
  display_text text not null,
  origin_kind text not null,
  edited_from_line_id uuid,
  created_by_member_id uuid,
  constraint autonomous_sourcing_learning_lines_pkey primary key (id),
  constraint autonomous_sourcing_learning_lines_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_learning_lines_ordinal_key
    unique (learnings_version_id, ordinal),
  constraint autonomous_sourcing_learning_lines_stable_key_key
    unique (learnings_version_id, stable_key),
  constraint autonomous_sourcing_learning_lines_version_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_lines_edited_from_fkey
    foreign key (edited_from_line_id, role_id)
    references app.autonomous_sourcing_learning_lines (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_lines_member_fkey
    foreign key (created_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_learning_lines_ordinal_check check (ordinal between 0 and 49),
  constraint autonomous_sourcing_learning_lines_stable_key_check check (
    pg_catalog.char_length(stable_key) between 1 and 100),
  constraint autonomous_sourcing_learning_lines_text_check check (
    pg_catalog.btrim(display_text) = display_text
    and pg_catalog.char_length(display_text) between 1 and 300),
  constraint autonomous_sourcing_learning_lines_origin_check check (
    origin_kind in ('agent', 'human')),
  constraint autonomous_sourcing_learning_lines_author_check check (
    (origin_kind = 'agent') = (created_by_member_id is null)),
  constraint autonomous_sourcing_learning_lines_edited_from_check check (
    edited_from_line_id is distinct from id)
);

comment on table app.autonomous_sourcing_learning_lines is
  'PRO-646. One numbered line of one learnings version, immutable. The text is Member-typed or agent-written free text of at most 300 characters and can name people. Every save writes the whole list again; the stable key follows a line from version to version, so an edited line is still the same learning.';
comment on column app.autonomous_sourcing_learning_lines.stable_key is
  'Follows the line across versions. An agent line carries the agent''s key and a line a Member adds is human: followed by its own id.';
comment on column app.autonomous_sourcing_learning_lines.origin_kind is
  'agent until a Member changes the text, human after. A line the Member only moves keeps its origin.';
comment on column app.autonomous_sourcing_learning_lines.edited_from_line_id is
  'The line of the parent version this one was edited from. A line carried over unchanged keeps the value of the line it was carried from. Null for a line written new.';
comment on column app.autonomous_sourcing_learning_lines.created_by_member_id is
  'The Member who wrote or last changed the text. Null exactly for an agent line.';

create table app.autonomous_sourcing_learning_line_decisions (
  line_id uuid not null,
  role_id uuid not null,
  decision_id uuid not null,
  constraint autonomous_sourcing_learning_line_decisions_pkey
    primary key (line_id, decision_id),
  constraint autonomous_sourcing_learning_line_decisions_line_fkey
    foreign key (line_id, role_id)
    references app.autonomous_sourcing_learning_lines (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_line_decisions_decision_fkey
    foreign key (decision_id, role_id)
    references app.autonomous_sourcing_review_decisions (id, role_id) on delete restrict
);

comment on table app.autonomous_sourcing_learning_line_decisions is
  'PRO-646. The review decisions a learnings line cites, immutable. A line a Member edits keeps the citations of the line it came from, so the decisions still explain where it started. Both keys carry the Role, so a line cannot cite another Role''s decision.';

create index autonomous_sourcing_learning_line_decisions_decision_idx
  on app.autonomous_sourcing_learning_line_decisions (decision_id);

create table app.autonomous_sourcing_learning_examples (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  learnings_version_id uuid not null,
  decision_id uuid not null,
  kind text not null,
  ordinal smallint not null,
  constraint autonomous_sourcing_learning_examples_pkey primary key (id),
  constraint autonomous_sourcing_learning_examples_decision_key
    unique (learnings_version_id, decision_id),
  constraint autonomous_sourcing_learning_examples_ordinal_key
    unique (learnings_version_id, ordinal),
  constraint autonomous_sourcing_learning_examples_version_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_examples_decision_fkey
    foreign key (decision_id, role_id)
    references app.autonomous_sourcing_review_decisions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_examples_kind_check check (
    kind in ('reject', 'approval', 'overrule')),
  constraint autonomous_sourcing_learning_examples_ordinal_check check (
    ordinal between 0 and 49)
);

comment on table app.autonomous_sourcing_learning_examples is
  'PRO-646. The review decisions a learnings version keeps as examples for the judge, immutable: a rejection, an approval, or a Member overruling the judge. A Member edit copies its parent''s examples and never changes them.';

create index autonomous_sourcing_learning_examples_decision_idx
  on app.autonomous_sourcing_learning_examples (decision_id);

create table app.autonomous_sourcing_learning_dismissals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  learnings_version_id uuid not null,
  line_id uuid not null,
  stable_key text not null,
  dismissed_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_learning_dismissals_pkey primary key (id),
  constraint autonomous_sourcing_learning_dismissals_line_key
    unique (learnings_version_id, line_id),
  constraint autonomous_sourcing_learning_dismissals_version_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_dismissals_line_fkey
    foreign key (line_id, role_id)
    references app.autonomous_sourcing_learning_lines (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_dismissals_member_fkey
    foreign key (dismissed_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_learning_dismissals_stable_key_check check (
    pg_catalog.char_length(stable_key) between 1 and 100)
);

comment on table app.autonomous_sourcing_learning_dismissals is
  'PRO-646. A line a Member deleted, immutable: the version that deleted it, the line, which holds the text, and who. Kept so the learning agent can be told not to bring the lesson back. Holds ids; the text is read from the immutable line.';

create index autonomous_sourcing_learning_dismissals_line_idx
  on app.autonomous_sourcing_learning_dismissals (line_id);

create trigger autonomous_sourcing_learning_versions_immutable
  before update or delete on app.autonomous_sourcing_learning_versions
  for each row execute function private.reject_immutable_product_row();
create trigger autonomous_sourcing_learning_lines_immutable
  before update or delete on app.autonomous_sourcing_learning_lines
  for each row execute function private.reject_immutable_product_row();
create trigger autonomous_sourcing_learning_line_decisions_immutable
  before update or delete on app.autonomous_sourcing_learning_line_decisions
  for each row execute function private.reject_immutable_product_row();
create trigger autonomous_sourcing_learning_examples_immutable
  before update or delete on app.autonomous_sourcing_learning_examples
  for each row execute function private.reject_immutable_product_row();
create trigger autonomous_sourcing_learning_dismissals_immutable
  before update or delete on app.autonomous_sourcing_learning_dismissals
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_learnings',
    'autonomous_sourcing_learning_versions',
    'autonomous_sourcing_learning_lines',
    'autonomous_sourcing_learning_line_decisions',
    'autonomous_sourcing_learning_examples',
    'autonomous_sourcing_learning_dismissals'
  ] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 3. The cycle and the judgement name the version they read
-- ---------------------------------------------------------------------------

-- Every value is null today, and a deployed writer leaves it null, so the keys
-- bind nothing that exists. The Role travels with the version id, so a cycle
-- cannot read another Role's learnings.
alter table app.autonomous_sourcing_cycles
  add constraint autonomous_sourcing_cycles_learnings_version_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict;
alter table app.autonomous_sourcing_judgements
  add constraint autonomous_sourcing_judgements_learnings_version_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict;

comment on column app.autonomous_sourcing_cycles.learnings_version_id is
  'The learnings version the cycle read, one of the Role''s own. Null until the engine reads learnings.';
comment on column app.autonomous_sourcing_judgements.learnings_version_id is
  'The learnings version the judge read, one of the Role''s own. Null until the judge input carries learnings.';

-- ---------------------------------------------------------------------------
-- 4. The list as the screen reads it
-- ---------------------------------------------------------------------------

-- Builds the whole view of a Role's learnings, so the web read and every later
-- door that shows it cannot disagree. A Role with no version answers nulls, lock
-- version 0 and empty lists. Every join carries the Role, so a line, a citation
-- or an example of another Role cannot appear. A cited decision shows what was
-- decided and why and never the person: no name, no profile, no link.
create function private.autonomous_sourcing_learnings_json(p_role_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  pointer_record app.autonomous_sourcing_learnings%rowtype;
  version_record app.autonomous_sourcing_learning_versions%rowtype;
begin
  policy_record := private.current_autonomous_sourcing_policy();

  select pointer_row.* into pointer_record
  from app.autonomous_sourcing_learnings as pointer_row
  where pointer_row.role_id = p_role_id;

  if pointer_record.current_version_id is not null then
    select version_row.* into version_record
    from app.autonomous_sourcing_learning_versions as version_row
    where version_row.id = pointer_record.current_version_id
      and version_row.role_id = p_role_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'versionId', version_record.id,
    'versionNumber', version_record.version_number,
    'lockVersion', coalesce(pointer_record.lock_version, 0),
    'source', version_record.source,
    'createdAt', version_record.created_at,
    'createdByName', (
      select coalesce(member_row.display_name, member_row.email::text)
      from app.members as member_row
      where member_row.id = version_record.created_by_member_id),
    'limits', pg_catalog.jsonb_build_object(
      'lines', policy_record.learning_lines_max,
      'examples', policy_record.learning_examples_max,
      'lineMaxLength', 300),
    'lines', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'lineId', line_row.id,
          'stableKey', line_row.stable_key,
          'ordinal', line_row.ordinal,
          'text', line_row.display_text,
          'originKind', line_row.origin_kind,
          'editedFromLineId', line_row.edited_from_line_id,
          'createdByName', (
            select coalesce(author_row.display_name, author_row.email::text)
            from app.members as author_row
            where author_row.id = line_row.created_by_member_id),
          'decisions', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'decisionId', decision_row.id,
                'decision', decision_row.decision,
                'quickPicks', pg_catalog.to_jsonb(decision_row.quick_picks),
                'note', decision_row.note,
                'decidedAt', decision_row.decided_at,
                'judgeVerdict', decision_row.judge_verdict,
                'superseded', exists (
                  select 1
                  from app.autonomous_sourcing_review_decisions as newer_row
                  where newer_row.supersedes_decision_id = decision_row.id
                    and newer_row.role_id = p_role_id))
              order by decision_row.decided_at, decision_row.id)
            from app.autonomous_sourcing_learning_line_decisions as link_row
            join app.autonomous_sourcing_review_decisions as decision_row
              on decision_row.id = link_row.decision_id
              and decision_row.role_id = link_row.role_id
            where link_row.line_id = line_row.id
              and link_row.role_id = p_role_id), '[]'::jsonb))
        order by line_row.ordinal)
      from app.autonomous_sourcing_learning_lines as line_row
      where line_row.learnings_version_id = version_record.id
        and line_row.role_id = p_role_id), '[]'::jsonb),
    'examples', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'decisionId', example_row.decision_id,
          'kind', example_row.kind,
          'ordinal', example_row.ordinal)
        order by example_row.ordinal)
      from app.autonomous_sourcing_learning_examples as example_row
      where example_row.learnings_version_id = version_record.id
        and example_row.role_id = p_role_id), '[]'::jsonb));
end
$function$;

comment on function private.autonomous_sourcing_learnings_json(uuid) is
  'PRO-646. A Role''s learnings as the screen reads them: the version, the limits in force, every line with the decisions it cites and the examples. A helper for the doors, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 5. Web read
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_learnings(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  learnings_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1 from app.roles as role_row where role_row.id = p_role_id
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  return query select 'loaded'::text,
    private.autonomous_sourcing_learnings_json(p_role_id);
end
$function$;

comment on function private.load_autonomous_sourcing_learnings(uuid, uuid, uuid) is
  'PRO-646. Reads a Role''s learnings for the Learnings screen. Outcomes: loaded, actor_forbidden for anyone but an active Member, role_not_found. Active-Member-pair checked, web only. It does not read the engine''s switch or the Role Brain, so the list can be read while the engine is off.';

-- ---------------------------------------------------------------------------
-- 6. Web edit
-- ---------------------------------------------------------------------------

-- Saves the whole list a Member sent as the Role's next version. Every entry is
-- {sourceLineId, text}: the line of the current version it comes from, or null
-- for a line the Member wrote, and its text, already trimmed. The list is
-- compared with the version and lock version the Member read; if another save
-- landed first the answer is stale and nothing is written. The pointer row is
-- the only lock, taken after the Member's row is shared. A Role with no pointer
-- yet gets one from its first save, so two first saves meet on the insert: the
-- second waits for the first to commit, does nothing, and finds the first's
-- version when it locks the row. A repeat of a finished save is answered under
-- that lock, before the list is compared with the one now in force, so a retry
-- reports what its first attempt did. The edit never reads the engine's switch
-- or the Role Brain's approval: learnings are kept while the engine is off. The
-- protected-attribute screen runs in the application command before this door,
-- which cannot run it.
create function private.edit_autonomous_sourcing_learnings(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_version_id uuid,
  p_expected_lock_version bigint,
  p_lines jsonb,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  version_id uuid,
  version_number integer,
  lock_version bigint,
  line_limit smallint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  pointer_record app.autonomous_sourcing_learnings%rowtype;
  current_version_record app.autonomous_sourcing_learning_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  source_record app.autonomous_sourcing_learning_lines%rowtype;
  request_scope text;
  request_hash text;
  entry jsonb;
  entry_text text;
  entry_source uuid;
  line_total integer;
  position_index integer;
  new_sources uuid[] := '{}'::uuid[];
  kept_sources uuid[] := '{}'::uuid[];
  new_texts text[] := '{}'::text[];
  seen_keys text[] := '{}'::text[];
  current_ids uuid[];
  current_texts text[];
  known_sources integer;
  written_time timestamptz := pg_catalog.transaction_timestamp();
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_version_number integer;
  stale_version_number integer;
  new_lock bigint;
  new_line_id uuid;
  brain_version_id uuid;
  added_total integer := 0;
  edited_total integer := 0;
  deleted_total integer := 0;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer,
      null::bigint, null::smallint, false;
    return;
  end if;

  if p_role_id is null or p_idempotency_key is null or p_correlation_id is null
    or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_lines is null or pg_catalog.jsonb_typeof(p_lines) <> 'array' then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      null::bigint, null::smallint, false;
    return;
  end if;

  line_total := pg_catalog.jsonb_array_length(p_lines);
  if line_total > 50 then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      null::bigint, null::smallint, false;
    return;
  end if;

  -- Each entry is exactly {sourceLineId, text}: a uuid or null, and a trimmed
  -- text of 1 to 300 characters. Neither a source line nor a text repeats.
  for position_index in 0 .. line_total - 1 loop
    entry := p_lines -> position_index;
    if pg_catalog.jsonb_typeof(entry) <> 'object' then
      return query select 'invalid_request'::text, null::uuid, null::integer,
        null::bigint, null::smallint, false;
      return;
    end if;
    if (select pg_catalog.array_agg(key_row.key_name
        order by key_row.key_name collate pg_catalog."C")
      from pg_catalog.jsonb_object_keys(entry) as key_row(key_name))
      is distinct from array['sourceLineId', 'text']::text[] then
      return query select 'invalid_request'::text, null::uuid, null::integer,
        null::bigint, null::smallint, false;
      return;
    end if;
    if pg_catalog.jsonb_typeof(entry -> 'text') <> 'string' then
      return query select 'invalid_request'::text, null::uuid, null::integer,
        null::bigint, null::smallint, false;
      return;
    end if;
    entry_text := entry ->> 'text';
    if pg_catalog.btrim(entry_text) <> entry_text
      or pg_catalog.char_length(entry_text) not between 1 and 300 then
      return query select 'invalid_request'::text, null::uuid, null::integer,
        null::bigint, null::smallint, false;
      return;
    end if;
    entry_source := null;
    if pg_catalog.jsonb_typeof(entry -> 'sourceLineId') = 'string' then
      if (entry ->> 'sourceLineId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return query select 'invalid_request'::text, null::uuid, null::integer,
          null::bigint, null::smallint, false;
        return;
      end if;
      entry_source := (entry ->> 'sourceLineId')::uuid;
    elsif pg_catalog.jsonb_typeof(entry -> 'sourceLineId') <> 'null' then
      return query select 'invalid_request'::text, null::uuid, null::integer,
        null::bigint, null::smallint, false;
      return;
    end if;
    if entry_source = any (kept_sources)
      or pg_catalog.lower(entry_text) = any (seen_keys) then
      return query select 'invalid_request'::text, null::uuid, null::integer,
        null::bigint, null::smallint, false;
      return;
    end if;
    new_sources := pg_catalog.array_append(new_sources, entry_source);
    if entry_source is not null then
      kept_sources := pg_catalog.array_append(kept_sources, entry_source);
    end if;
    new_texts := pg_catalog.array_append(new_texts, entry_text);
    seen_keys := pg_catalog.array_append(seen_keys, pg_catalog.lower(entry_text));
  end loop;

  policy_record := private.current_autonomous_sourcing_policy();
  if line_total > policy_record.learning_lines_max then
    return query select 'too_many_lines'::text, null::uuid, null::integer,
      null::bigint, policy_record.learning_lines_max, false;
    return;
  end if;

  if not exists (
    select 1 from app.roles as role_row where role_row.id = p_role_id
  ) then
    return query select 'role_not_found'::text, null::uuid, null::integer,
      null::bigint, policy_record.learning_lines_max, false;
    return;
  end if;

  select pointer_row.* into pointer_record
  from app.autonomous_sourcing_learnings as pointer_row
  where pointer_row.role_id = p_role_id
  for update;

  if pointer_record.role_id is null then
    -- No version has been saved. The list the Member read was the empty one, a
    -- source line cannot exist, and an empty list changes nothing and creates no
    -- row.
    if p_expected_version_id is not null or p_expected_lock_version <> 0 then
      return query select 'stale'::text, null::uuid, null::integer, 0::bigint,
        policy_record.learning_lines_max, false;
      return;
    end if;
    if line_total = 0 then
      return query select 'unchanged'::text, null::uuid, null::integer, 0::bigint,
        policy_record.learning_lines_max, false;
      return;
    end if;
    if pg_catalog.cardinality(kept_sources) > 0 then
      return query select 'invalid_request'::text, null::uuid, null::integer,
        null::bigint, policy_record.learning_lines_max, false;
      return;
    end if;
    insert into app.autonomous_sourcing_learnings (role_id)
    values (p_role_id)
    on conflict (role_id) do nothing;
    select pointer_row.* into pointer_record
    from app.autonomous_sourcing_learnings as pointer_row
    where pointer_row.role_id = p_role_id
    for update;
  end if;

  request_scope := 'autonomous_sourcing.learnings:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'edit_autonomous_sourcing_learnings',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'expectedVersionId', p_expected_version_id,
      'expectedLockVersion', p_expected_lock_version,
      'lines', p_lines)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_learning_version' then
      return query select 'idempotency_conflict'::text, null::uuid, null::integer,
        null::bigint, policy_record.learning_lines_max, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'versionNumber')::integer,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      (idempotency_record.response_json ->> 'lineLimit')::smallint,
      true;
    return;
  end if;

  if pointer_record.current_version_id is distinct from p_expected_version_id
    or pointer_record.lock_version <> p_expected_lock_version then
    select version_row.version_number into stale_version_number
    from app.autonomous_sourcing_learning_versions as version_row
    where version_row.id = pointer_record.current_version_id
      and version_row.role_id = p_role_id;
    return query select 'stale'::text, pointer_record.current_version_id,
      stale_version_number, pointer_record.lock_version,
      policy_record.learning_lines_max, false;
    return;
  end if;

  if pointer_record.current_version_id is not null then
    select version_row.* into current_version_record
    from app.autonomous_sourcing_learning_versions as version_row
    where version_row.id = pointer_record.current_version_id
      and version_row.role_id = p_role_id;
  end if;

  -- Every source line is a line of this Role's current version. A line of
  -- another Role or of an older version is refused.
  select pg_catalog.count(*)::integer into known_sources
  from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = pointer_record.current_version_id
    and line_row.role_id = p_role_id
    and line_row.id = any (kept_sources);
  if known_sources <> pg_catalog.cardinality(kept_sources) then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      null::bigint, policy_record.learning_lines_max, false;
    return;
  end if;

  select coalesce(pg_catalog.array_agg(line_row.id order by line_row.ordinal),
      '{}'::uuid[]),
    coalesce(pg_catalog.array_agg(line_row.display_text order by line_row.ordinal),
      '{}'::text[])
  into current_ids, current_texts
  from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = pointer_record.current_version_id
    and line_row.role_id = p_role_id;

  if current_ids = new_sources and current_texts = new_texts then
    return query select 'unchanged'::text, current_version_record.id,
      current_version_record.version_number, pointer_record.lock_version,
      policy_record.learning_lines_max, false;
    return;
  end if;

  select brain_row.latest_approved_version_id into brain_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into new_version_number
  from app.autonomous_sourcing_learning_versions as version_row
  where version_row.role_id = p_role_id;

  insert into app.autonomous_sourcing_learning_versions (
    id, role_id, version_number, parent_version_id, source, policy_version_id,
    role_brain_version_id, created_by_member_id, decisions_through_id,
    decisions_through_at, line_count, created_at
  ) values (
    new_version_id, p_role_id, new_version_number,
    pointer_record.current_version_id, 'human_edit', policy_record.id,
    brain_version_id, p_actor_member_id,
    current_version_record.decisions_through_id,
    current_version_record.decisions_through_at, line_total, written_time
  );

  for position_index in 1 .. line_total loop
    new_line_id := pg_catalog.gen_random_uuid();
    entry_source := new_sources[position_index];
    entry_text := new_texts[position_index];
    if entry_source is null then
      insert into app.autonomous_sourcing_learning_lines (
        id, role_id, learnings_version_id, ordinal, stable_key, display_text,
        origin_kind, created_by_member_id
      ) values (
        new_line_id, p_role_id, new_version_id, position_index - 1,
        'human:' || new_line_id::text, entry_text, 'human', p_actor_member_id
      );
      added_total := added_total + 1;
      continue;
    end if;

    select line_row.* into source_record
    from app.autonomous_sourcing_learning_lines as line_row
    where line_row.id = entry_source
      and line_row.learnings_version_id = pointer_record.current_version_id
      and line_row.role_id = p_role_id;

    if entry_text = source_record.display_text then
      insert into app.autonomous_sourcing_learning_lines (
        id, role_id, learnings_version_id, ordinal, stable_key, display_text,
        origin_kind, edited_from_line_id, created_by_member_id
      ) values (
        new_line_id, p_role_id, new_version_id, position_index - 1,
        source_record.stable_key, entry_text, source_record.origin_kind,
        source_record.edited_from_line_id, source_record.created_by_member_id
      );
    else
      insert into app.autonomous_sourcing_learning_lines (
        id, role_id, learnings_version_id, ordinal, stable_key, display_text,
        origin_kind, edited_from_line_id, created_by_member_id
      ) values (
        new_line_id, p_role_id, new_version_id, position_index - 1,
        source_record.stable_key, entry_text, 'human', source_record.id,
        p_actor_member_id
      );
      edited_total := edited_total + 1;
    end if;

    insert into app.autonomous_sourcing_learning_line_decisions (
      line_id, role_id, decision_id
    )
    select new_line_id, p_role_id, link_row.decision_id
    from app.autonomous_sourcing_learning_line_decisions as link_row
    where link_row.line_id = source_record.id and link_row.role_id = p_role_id;
  end loop;

  insert into app.autonomous_sourcing_learning_examples (
    role_id, learnings_version_id, decision_id, kind, ordinal
  )
  select p_role_id, new_version_id, example_row.decision_id, example_row.kind,
    example_row.ordinal
  from app.autonomous_sourcing_learning_examples as example_row
  where example_row.learnings_version_id = pointer_record.current_version_id
    and example_row.role_id = p_role_id;

  insert into app.autonomous_sourcing_learning_dismissals (
    role_id, learnings_version_id, line_id, stable_key, dismissed_by_member_id,
    created_at
  )
  select p_role_id, new_version_id, line_row.id, line_row.stable_key,
    p_actor_member_id, written_time
  from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = pointer_record.current_version_id
    and line_row.role_id = p_role_id
    and not (line_row.id = any (kept_sources));
  get diagnostics deleted_total = row_count;

  update app.autonomous_sourcing_learnings as pointer_row set
    current_version_id = new_version_id,
    lock_version = pointer_row.lock_version + 1,
    updated_at = written_time
  where pointer_row.role_id = p_role_id
  returning pointer_row.lock_version into new_lock;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.learnings_edited', 'autonomous_sourcing_learning_version',
    new_version_id, 'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'versionId', new_version_id,
      'versionNumber', new_version_number,
      'parentVersionId', pointer_record.current_version_id,
      'lineCount', line_total,
      'addedCount', added_total,
      'editedCount', edited_total,
      'deletedCount', deleted_total),
    written_time
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_learning_version', new_version_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'edited',
      'versionNumber', new_version_number,
      'lockVersion', new_lock,
      'lineLimit', policy_record.learning_lines_max),
    written_time, written_time, written_time + interval '24 hours'
  );

  return query select 'edited'::text, new_version_id, new_version_number,
    new_lock, policy_record.learning_lines_max, false;
end
$function$;

comment on function private.edit_autonomous_sourcing_learnings(uuid, uuid, uuid, uuid, bigint, jsonb, uuid, uuid) is
  'PRO-646. Saves a Role''s whole list of learnings as its next version. Outcomes: edited, replayed, unchanged, stale, too_many_lines, invalid_request, role_not_found, idempotency_conflict and actor_forbidden. A stale, refused or unchanged save writes nothing. A line the Member keeps stays as it was, a line they change becomes human and keeps its citations, a new line is human, and a deleted line is recorded as dismissed. Active-Member-pair checked, web only. The application screens every line for protected attributes before it calls this door; the door cannot.';

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function private.autonomous_sourcing_learnings_json(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.load_autonomous_sourcing_learnings(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.edit_autonomous_sourcing_learnings(uuid, uuid, uuid, uuid, bigint, jsonb, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.load_autonomous_sourcing_learnings(uuid, uuid, uuid)
to provena_web;
grant execute on function private.edit_autonomous_sourcing_learnings(uuid, uuid, uuid, uuid, bigint, jsonb, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 8. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  table_name text;
  door text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_learnings',
    'autonomous_sourcing_learning_versions',
    'autonomous_sourcing_learning_lines',
    'autonomous_sourcing_learning_line_decisions',
    'autonomous_sourcing_learning_examples',
    'autonomous_sourcing_learning_dismissals'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policies as policy_row
        where policy_row.schemaname = 'app' and policy_row.tablename = table_name
          and policy_row.policyname = 'backup_select') <> 1
      or exists (
        select 1
        from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
          ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
          ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
        cross join (values ('select'), ('insert'), ('update'), ('delete'),
          ('truncate'), ('references'), ('trigger')) as privilege(privilege_name)
        where pg_catalog.has_table_privilege(runtime_role.role_name,
          'app.' || table_name, privilege.privilege_name)) then
      raise exception 'A learnings table is not locked down: %', table_name;
    end if;
  end loop;

  foreach table_name in array array[
    'autonomous_sourcing_learning_versions',
    'autonomous_sourcing_learning_lines',
    'autonomous_sourcing_learning_line_decisions',
    'autonomous_sourcing_learning_examples',
    'autonomous_sourcing_learning_dismissals'
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = pg_catalog.to_regclass('app.' || table_name)
        and trigger_row.tgname = table_name || '_immutable'
        and not trigger_row.tgisinternal) then
      raise exception 'A learnings table is not immutable: %', table_name;
    end if;
  end loop;

  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname in (
        'autonomous_sourcing_cycles_learnings_version_fkey',
        'autonomous_sourcing_judgements_learnings_version_fkey',
        'autonomous_sourcing_learnings_version_fkey',
        'autonomous_sourcing_learning_line_decisions_decision_fkey',
        'autonomous_sourcing_learning_examples_decision_fkey',
        'autonomous_sourcing_learning_versions_watermark_fkey')
      and not constraint_row.convalidated
  ) or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname in (
        'autonomous_sourcing_cycles_learnings_version_fkey',
        'autonomous_sourcing_judgements_learnings_version_fkey',
        'autonomous_sourcing_learnings_version_fkey',
        'autonomous_sourcing_learning_line_decisions_decision_fkey',
        'autonomous_sourcing_learning_examples_decision_fkey',
        'autonomous_sourcing_learning_versions_watermark_fkey',
        'autonomous_sourcing_review_decisions_id_role_key')) <> 7 then
    raise exception 'A learnings foreign key is missing or not validated.';
  end if;

  if (select policy_row.learning_lines_max || ':' || policy_row.learning_examples_max
      from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1) is distinct from '15:10' then
    raise exception 'Policy version 1 does not read 15 lines and 10 examples.';
  end if;

  if exists (
    select 1
    from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.load_autonomous_sourcing_learnings(uuid,uuid,uuid)'),
      ('private.edit_autonomous_sourcing_learnings(uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid)')
    ) as doors(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE')
  ) then
    raise exception 'A learnings door is callable by a role other than the web runtime.';
  end if;
  foreach door in array array[
    'private.load_autonomous_sourcing_learnings(uuid,uuid,uuid)',
    'private.edit_autonomous_sourcing_learnings(uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
      raise exception 'The web runtime cannot call a learnings door: %', door;
    end if;
  end loop;

  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.autonomous_sourcing_learnings_json(uuid)', 'EXECUTE')
  ) then
    raise exception 'The learnings helper is callable by a runtime role.';
  end if;
end
$check$;

-- Purely additive for a deployed build: six new tables, two defaulted policy
-- columns that no deployed door lists or returns, a unique key that holds
-- because ids are already unique, two foreign keys that bind columns every
-- deployed writer leaves null, and two new web doors. Only the web build calls
-- the doors, so the head and the web minimum move to this revision. The worker
-- never calls them, so its minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261121201241', '20261117030958', null);

reset search_path;
reset role;

commit;
