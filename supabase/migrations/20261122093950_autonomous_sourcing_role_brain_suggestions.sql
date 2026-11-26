begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-650. When the Members keep disagreeing with the judge in the same way, the
-- Role Brain may be wrong, and the engine says so. A sweep reads the review
-- decisions of each Role and raises a suggestion when five current decisions agree
-- on one subject: Members approved people the judge read as not_met on one
-- must-have (only the reject sample can show a Member such a person), or rejected
-- people the judge called strong or maybe with every must-have met, giving the
-- same quick pick. The sweep runs from the cron whether or not the learning prompt
-- is active, because it reads decisions and judgements and no agent.
--
-- The engine never writes a Role Brain row. A suggestion is a note for a Member,
-- who changes the Role Brain on the Overview through the doors that exist and
-- approves the change like any other. When the approved version changes, an open
-- suggestion becomes out of date: it was raised against a version that is no
-- longer in force, and the evidence it cites was gathered under that version.
--
-- A decision is cited at most once per kind and subject, so a dismissed suggestion
-- is never raised again from the same decisions. Evidence is a list of decision
-- ids; a judgement's reading evidence, a profile and a person are never copied.
-- Nothing here calls a provider.

do $check$
declare
  table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'autonomous_sourcing_settings',
    'autonomous_sourcing_judgements',
    'autonomous_sourcing_results',
    'autonomous_sourcing_review_decisions',
    'role_brains',
    'role_brain_versions',
    'role_brain_items',
    'idempotency_records',
    'audit_events',
    'members',
    'roles',
    'companies'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the autonomous sourcing Role Brain suggestions rely on is missing: %',
        table_name;
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or pg_catalog.to_regprocedure(
      'private.draw_autonomous_sourcing_reject_sample(uuid,timestamptz)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_judgement_is_bounded(jsonb,jsonb,text,text)') is null then
    raise exception 'A function the autonomous sourcing Role Brain suggestions rely on is missing.';
  end if;
  if (select pg_catalog.count(*)
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_review_decisions_id_role_key'
        and constraint_row.convalidated) <> 1 then
    raise exception 'The decision key by Role the evidence table points at is missing.';
  end if;
  foreach table_name in array array[
    'autonomous_sourcing_role_brain_suggestions',
    'autonomous_sourcing_role_brain_suggestion_evidence',
    'autonomous_sourcing_role_brain_suggestion_checks'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is not null then
      raise exception 'The autonomous sourcing Role Brain suggestions already exist: %',
        table_name;
    end if;
  end loop;
  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname = 'role_brain_suggestion_min_disagreements'
        and not attribute_row.attisdropped)
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_role_brain_disagreements(uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.raise_autonomous_sourcing_role_brain_suggestions(integer,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_role_brain_suggestions(uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.resolve_autonomous_sourcing_role_brain_suggestion(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)')
      is not null then
    raise exception 'The autonomous sourcing Role Brain suggestion objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The threshold, in the policy row
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row
-- trigger, so version 1 reads 5 without an update and every insert that lists its
-- own columns keeps working. Each suggestion records the threshold it was raised at.
alter table app.autonomous_sourcing_policy_versions
  add column role_brain_suggestion_min_disagreements smallint not null default 5,
  add constraint autonomous_sourcing_policy_versions_suggestion_threshold_check check (
    role_brain_suggestion_min_disagreements between 2 and 100);

comment on column app.autonomous_sourcing_policy_versions.role_brain_suggestion_min_disagreements is
  'PRO-650. The fewest current Member decisions that disagree with the judge in the same way, on one must-have or one reject quick pick, before the sweep raises a Role Brain suggestion, from 2 to 100.';

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_role_brain_suggestions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  kind text not null,
  subject_key text not null,
  role_brain_version_id uuid not null,
  policy_version_id uuid not null,
  threshold smallint not null,
  status text not null default 'open',
  lock_version bigint not null default 0,
  raised_at timestamptz not null default pg_catalog.transaction_timestamp(),
  resolved_at timestamptz,
  resolved_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_role_brain_suggestions_pkey primary key (id),
  constraint autonomous_sourcing_role_brain_suggestions_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_role_brain_suggestions_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_role_brain_suggestions_version_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  constraint autonomous_sourcing_role_brain_suggestions_policy_fkey
    foreign key (policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  constraint autonomous_sourcing_role_brain_suggestions_member_fkey
    foreign key (resolved_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_role_brain_suggestions_kind_check check (
    kind in ('approved_missing_must_have', 'rejected_meeting_all')),
  constraint autonomous_sourcing_role_brain_suggestions_status_check check (
    status in ('open', 'dismissed', 'done', 'out_of_date')),
  constraint autonomous_sourcing_role_brain_suggestions_subject_check check (
    case kind
      when 'rejected_meeting_all' then subject_key in (
        'wrong_level', 'wrong_background', 'wrong_company_type', 'job_hopper', 'location')
      else pg_catalog.char_length(subject_key) between 1 and 200
    end),
  constraint autonomous_sourcing_role_brain_suggestions_threshold_check check (
    threshold between 2 and 100),
  constraint autonomous_sourcing_role_brain_suggestions_lock_check check (lock_version >= 0),
  constraint autonomous_sourcing_role_brain_suggestions_resolution_check check (
    (status = 'open') = (resolved_at is null)),
  constraint autonomous_sourcing_role_brain_suggestions_resolver_check check (
    (status in ('dismissed', 'done')) = (resolved_by_member_id is not null))
);

comment on table app.autonomous_sourcing_role_brain_suggestions is
  'PRO-650. A note that the Members keep disagreeing with the judge in one way, raised against the approved Role Brain version: approved_missing_must_have names a must-have by its stable key, rejected_meeting_all names a reject quick pick. At most one is open per Role, kind and subject. Raised and set out_of_date by the sweep, dismissed or done by a Member, and never edited after that. It carries no text of its own, and the engine never writes the Role Brain it points at.';
comment on column app.autonomous_sourcing_role_brain_suggestions.subject_key is
  'The stable key of the must-have of the suggestion''s Role Brain version for approved_missing_must_have, one of the five reject quick picks for rejected_meeting_all.';
comment on column app.autonomous_sourcing_role_brain_suggestions.role_brain_version_id is
  'The approved Role Brain version the evidence was judged under. It has no Role column, so the doors join it through role_brains.';
comment on column app.autonomous_sourcing_role_brain_suggestions.threshold is
  'The policy''s minimum when the suggestion was raised.';
comment on column app.autonomous_sourcing_role_brain_suggestions.resolved_by_member_id is
  'The Member who dismissed it or marked it done. Null while it is open and when the sweep marked it out_of_date.';

create unique index autonomous_sourcing_role_brain_suggestions_one_open_key
  on app.autonomous_sourcing_role_brain_suggestions (role_id, kind, subject_key)
  where status = 'open';
create index autonomous_sourcing_role_brain_suggestions_role_idx
  on app.autonomous_sourcing_role_brain_suggestions (role_id, status, raised_at desc, id);
create index autonomous_sourcing_role_brain_suggestions_version_idx
  on app.autonomous_sourcing_role_brain_suggestions (role_brain_version_id);

comment on index app.autonomous_sourcing_role_brain_suggestions_one_open_key is
  'PRO-650. A subject has at most one open suggestion; later disagreements join its evidence.';

create function private.protect_autonomous_sourcing_role_brain_suggestion()
returns trigger
language plpgsql
volatile
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'Role Brain suggestions are retained.';
  end if;
  if new.id is distinct from old.id
    or new.role_id is distinct from old.role_id
    or new.kind is distinct from old.kind
    or new.subject_key is distinct from old.subject_key
    or new.role_brain_version_id is distinct from old.role_brain_version_id
    or new.policy_version_id is distinct from old.policy_version_id
    or new.threshold is distinct from old.threshold
    or new.raised_at is distinct from old.raised_at
    or new.created_at is distinct from old.created_at
    or old.status <> 'open'
    or new.status = 'open'
    or new.lock_version is distinct from old.lock_version + 1 then
    raise exception using errcode = '55000',
      message = 'A Role Brain suggestion can only be closed once, and its subject and version never change.';
  end if;
  return new;
end
$function$;

comment on function private.protect_autonomous_sourcing_role_brain_suggestion() is
  'PRO-650. The guard of the suggestion table: it refuses a delete, a change to the Role, kind, subject, version, policy or threshold, a second change after the suggestion was closed, and any change that does not bump the lock version by one. A trigger function; granted to no runtime role.';

create trigger autonomous_sourcing_role_brain_suggestions_protected
  before update or delete on app.autonomous_sourcing_role_brain_suggestions
  for each row execute function private.protect_autonomous_sourcing_role_brain_suggestion();

-- The decisions a suggestion cites. Immutable: a decision is added when it is
-- found and never removed, so a dismissed suggestion keeps what it stood on.
create table app.autonomous_sourcing_role_brain_suggestion_evidence (
  suggestion_id uuid not null,
  role_id uuid not null,
  decision_id uuid not null,
  added_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_rb_suggestion_evidence_pkey
    primary key (suggestion_id, decision_id),
  constraint autonomous_sourcing_rb_suggestion_evidence_suggestion_fkey
    foreign key (suggestion_id, role_id)
    references app.autonomous_sourcing_role_brain_suggestions (id, role_id)
    on delete restrict,
  constraint autonomous_sourcing_rb_suggestion_evidence_decision_fkey
    foreign key (decision_id, role_id)
    references app.autonomous_sourcing_review_decisions (id, role_id)
    on delete restrict
);

comment on table app.autonomous_sourcing_role_brain_suggestion_evidence is
  'PRO-650. The review decisions a Role Brain suggestion cites, by id and Role together, so a suggestion can only cite a decision of its own Role. Written by the sweep and immutable. It holds ids, never a person, a profile or a quote from the judgement.';

create index autonomous_sourcing_rb_suggestion_evidence_decision_idx
  on app.autonomous_sourcing_role_brain_suggestion_evidence (role_id, decision_id);

create trigger autonomous_sourcing_role_brain_suggestion_evidence_immutable
  before update or delete on app.autonomous_sourcing_role_brain_suggestion_evidence
  for each row execute function private.reject_immutable_product_row();

-- What the sweep last looked at for a Role. The decision count only grows, so a
-- changed count is the signal of a new decision however the commits interleave.
create table app.autonomous_sourcing_role_brain_suggestion_checks (
  role_id uuid not null,
  decision_count integer not null default 0,
  role_brain_version_id uuid,
  checked_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_rb_suggestion_checks_pkey primary key (role_id),
  constraint autonomous_sourcing_rb_suggestion_checks_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_rb_suggestion_checks_version_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  constraint autonomous_sourcing_rb_suggestion_checks_count_check check (decision_count >= 0)
);

comment on table app.autonomous_sourcing_role_brain_suggestion_checks is
  'PRO-650. One row per Role the sweep has looked at: how many review decisions the Role had and which approved Role Brain version it read. A Role is looked at again when either changes or when an open suggestion no longer matches the approved version. Written only by private.raise_autonomous_sourcing_role_brain_suggestions. Holds no text.';

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_role_brain_suggestions',
    'autonomous_sourcing_role_brain_suggestion_evidence',
    'autonomous_sourcing_role_brain_suggestion_checks'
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
-- 3. The rule, in SQL: the disagreements nobody has cited yet
-- ---------------------------------------------------------------------------

-- Every disagreement of the Role's current decisions with the judge that no
-- suggestion of the same kind and subject has cited, one row per decision and
-- subject. A decision counts when no later decision replaced it and its judgement
-- is a judged one pinned to p_version_id. An approval counts on each must-have of
-- that version its judgement read as not_met, the reject sample included: it is the
-- only way a not_met person reaches a Member. A rejection counts on each of the five
-- reject quick picks when the judge's final verdict is strong or maybe and no
-- reading is anything but met. It reads each reading's code-kept value and never
-- its evidence. The five picks are compared with the domain list by a parity test.
-- A helper; granted to no runtime role.
create function private.autonomous_sourcing_role_brain_disagreements(
  p_role_id uuid,
  p_version_id uuid
)
returns table (
  kind text,
  subject_key text,
  decision_id uuid,
  decided_at timestamptz
)
language sql
stable
set search_path = ''
as $function$
  with candidate as (
    select decision_row.id as candidate_id, decision_row.decision as candidate_decision,
      decision_row.quick_picks as candidate_picks,
      decision_row.decided_at as candidate_decided_at,
      judgement_row.verdict as candidate_verdict,
      judgement_row.must_have_readings_json as candidate_readings
    from app.autonomous_sourcing_review_decisions as decision_row
    join app.autonomous_sourcing_judgements as judgement_row
      on judgement_row.id = decision_row.judgement_id
      and judgement_row.result_id = decision_row.result_id
      and judgement_row.role_id = decision_row.role_id
    where decision_row.role_id = p_role_id
      and judgement_row.status = 'judged'
      and judgement_row.role_brain_version_id = p_version_id
      and not exists (
        select 1
        from app.autonomous_sourcing_review_decisions as newer_row
        where newer_row.supersedes_decision_id = decision_row.id
          and newer_row.role_id = p_role_id)
  ),
  disagreement as (
    select 'approved_missing_must_have'::text as found_kind,
      reading.entry ->> 'stableKey' as found_subject,
      candidate.candidate_id as found_decision,
      candidate.candidate_decided_at as found_decided_at
    from candidate
    cross join lateral pg_catalog.jsonb_array_elements(candidate.candidate_readings)
      as reading(entry)
    where candidate.candidate_decision = 'approved'
      and reading.entry ->> 'reading' = 'not_met'
      and exists (
        select 1
        from app.role_brain_items as item_row
        where item_row.role_brain_version_id = p_version_id
          and item_row.section = 'must_have'
          and item_row.stable_key = reading.entry ->> 'stableKey')
    union
    select 'rejected_meeting_all'::text, pick.code, candidate.candidate_id,
      candidate.candidate_decided_at
    from candidate
    cross join lateral pg_catalog.unnest(candidate.candidate_picks) as pick(code)
    where candidate.candidate_decision = 'rejected'
      and candidate.candidate_verdict in ('strong', 'maybe')
      and not exists (
        select 1
        from pg_catalog.jsonb_array_elements(candidate.candidate_readings) as reading(entry)
        where reading.entry ->> 'reading' <> 'met')
      and pick.code = any (pg_catalog.string_to_array(
        $autonomous_suggestion_picks$wrong_level,wrong_background,wrong_company_type,job_hopper,location$autonomous_suggestion_picks$,
        ','))
  )
  select disagreement.found_kind, disagreement.found_subject,
    disagreement.found_decision, disagreement.found_decided_at
  from disagreement
  where not exists (
    select 1
    from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
    join app.autonomous_sourcing_role_brain_suggestions as suggestion_row
      on suggestion_row.id = evidence_row.suggestion_id
      and suggestion_row.role_id = evidence_row.role_id
    where evidence_row.role_id = p_role_id
      and evidence_row.decision_id = disagreement.found_decision
      and suggestion_row.kind = disagreement.found_kind
      and suggestion_row.subject_key = disagreement.found_subject)
$function$;

comment on function private.autonomous_sourcing_role_brain_disagreements(uuid, uuid) is
  'PRO-650. The Role''s current review decisions that disagree with the judge under the given approved Role Brain version and that no suggestion of the same kind and subject has cited: approvals of a not_met must-have, and rejections of a strong or maybe person with every must-have met, one row per quick pick. Reads each reading''s value, never its evidence. A helper for the sweep; granted to no runtime role.';

-- ---------------------------------------------------------------------------
-- 4. Worker door: the sweep
-- ---------------------------------------------------------------------------

-- Looks at up to p_batch_size Roles that have a switch row and something new to
-- read: no check yet, a different number of decisions, a different approved Role
-- Brain version, or an open suggestion the approved version has left behind.
-- For each it takes the locks the cron's visit takes, in the same order and
-- without waiting for any: the Company, the Role and the Role Brain. A Role
-- one of them holds is left for the next tick. Then it marks the Role's open
-- suggestions of an older version out_of_date, and, when a version is approved,
-- opens a suggestion for each subject that has reached the policy's threshold and
-- adds the uncited decisions to the open suggestion of each other subject. A
-- suggestion a Member is resolving at that moment is skipped and the Role is
-- left to be looked at again. The door reads the Role Brain and never writes it,
-- reads no prompt and calls no provider. It answers one row per Role it looked at.
create function private.raise_autonomous_sourcing_role_brain_suggestions(
  p_batch_size integer,
  p_correlation_id uuid
)
returns table (
  role_id uuid,
  raised_count integer,
  evidence_added_count integer,
  out_of_date_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  due_role record;
  group_row record;
  stale_row record;
  role_company_id uuid;
  brain_id uuid;
  approved_id uuid;
  open_id uuid;
  open_version_id uuid;
  new_id uuid;
  live_count integer;
  raised_total integer;
  added_total integer;
  out_of_date_total integer;
  group_total integer;
  looked_again boolean;
  written_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_batch_size is null or p_batch_size not between 1 and 100
    or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'The Role Brain suggestion sweep request is invalid.';
  end if;

  policy_record := private.current_autonomous_sourcing_policy();

  for due_role in
    select setting_row.role_id as due_id
    from app.autonomous_sourcing_settings as setting_row
    left join app.autonomous_sourcing_role_brain_suggestion_checks as check_row
      on check_row.role_id = setting_row.role_id
    left join app.role_brains as brain_row on brain_row.role_id = setting_row.role_id
    where check_row.role_id is null
      or check_row.role_brain_version_id is distinct from brain_row.latest_approved_version_id
      or check_row.decision_count <> (
        select pg_catalog.count(*)::integer
        from app.autonomous_sourcing_review_decisions as decision_row
        where decision_row.role_id = setting_row.role_id)
      or exists (
        select 1
        from app.autonomous_sourcing_role_brain_suggestions as open_row
        where open_row.role_id = setting_row.role_id
          and open_row.status = 'open'
          and open_row.role_brain_version_id
            is distinct from brain_row.latest_approved_version_id)
    order by setting_row.role_id
    limit p_batch_size
  loop
    select role_row.company_id into role_company_id
    from app.roles as role_row
    where role_row.id = due_role.due_id;
    if role_company_id is null then
      continue;
    end if;

    -- Company, then Role, then the Role Brain, each skipped when another session
    -- holds it, never waited for.
    perform 1 from app.companies as company_row
    where company_row.id = role_company_id
    for share skip locked;
    if not found then
      continue;
    end if;
    perform 1 from app.roles as role_row
    where role_row.id = due_role.due_id
    for no key update skip locked;
    if not found then
      continue;
    end if;
    select brain_row.id into brain_id
    from app.role_brains as brain_row
    where brain_row.role_id = due_role.due_id;
    if brain_id is not null then
      perform 1 from app.role_brains as brain_row
      where brain_row.id = brain_id
      for share skip locked;
      if not found then
        continue;
      end if;
    end if;
    select brain_row.latest_approved_version_id into approved_id
    from app.role_brains as brain_row
    where brain_row.id = brain_id;

    insert into app.autonomous_sourcing_role_brain_suggestion_checks (role_id)
    values (due_role.due_id)
    on conflict (role_id) do nothing;
    perform 1 from app.autonomous_sourcing_role_brain_suggestion_checks as check_row
    where check_row.role_id = due_role.due_id
    for update skip locked;
    if not found then
      continue;
    end if;

    -- Read the count before the decisions: one that commits meanwhile is counted
    -- on the next look, and a decision is never cited twice.
    select pg_catalog.count(*)::integer into live_count
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.role_id = due_role.due_id;

    raised_total := 0;
    added_total := 0;
    out_of_date_total := 0;
    looked_again := false;

    for stale_row in
      with stale as (
        select open_row.id
        from app.autonomous_sourcing_role_brain_suggestions as open_row
        where open_row.role_id = due_role.due_id
          and open_row.status = 'open'
          and open_row.role_brain_version_id is distinct from approved_id
        order by open_row.id
        for update skip locked)
      update app.autonomous_sourcing_role_brain_suggestions as suggestion_row set
        status = 'out_of_date',
        resolved_at = written_time,
        lock_version = suggestion_row.lock_version + 1,
        updated_at = written_time
      from stale
      where suggestion_row.id = stale.id
      returning suggestion_row.id as stale_id, suggestion_row.kind as stale_kind,
        suggestion_row.subject_key as stale_subject,
        suggestion_row.role_brain_version_id as stale_version_id
    loop
      out_of_date_total := out_of_date_total + 1;
      insert into app.audit_events (
        action, resource_type, resource_id, actor_kind, correlation_id, after_json,
        occurred_at
      ) values (
        'autonomous_sourcing.role_brain_suggestion_out_of_date',
        'autonomous_sourcing_role_brain_suggestion', stale_row.stale_id,
        'system'::app.actor_kind, p_correlation_id,
        pg_catalog.jsonb_build_object(
          'roleId', due_role.due_id,
          'suggestionId', stale_row.stale_id,
          'kind', stale_row.stale_kind,
          'subjectKey', stale_row.stale_subject,
          'roleBrainVersionId', stale_row.stale_version_id,
          'approvedVersionId', approved_id),
        written_time);
    end loop;
    -- One a Member was resolving was skipped; it keeps the Role due.
    if exists (
      select 1
      from app.autonomous_sourcing_role_brain_suggestions as open_row
      where open_row.role_id = due_role.due_id
        and open_row.status = 'open'
        and open_row.role_brain_version_id is distinct from approved_id) then
      looked_again := true;
    end if;

    if approved_id is not null then
      for group_row in
        select found_row.kind as group_kind, found_row.subject_key as group_subject,
          pg_catalog.array_agg(found_row.decision_id order by found_row.decision_id)
            as group_decisions
        from private.autonomous_sourcing_role_brain_disagreements(
          due_role.due_id, approved_id) as found_row
        group by found_row.kind, found_row.subject_key
        order by found_row.kind collate pg_catalog."C",
          found_row.subject_key collate pg_catalog."C"
      loop
        group_total := pg_catalog.cardinality(group_row.group_decisions);

        open_id := null;
        select open_row.id, open_row.role_brain_version_id
        into open_id, open_version_id
        from app.autonomous_sourcing_role_brain_suggestions as open_row
        where open_row.role_id = due_role.due_id
          and open_row.kind = group_row.group_kind
          and open_row.subject_key = group_row.group_subject
          and open_row.status = 'open';

        if open_id is not null then
          if open_version_id is distinct from approved_id then
            looked_again := true;
            continue;
          end if;
          perform 1 from app.autonomous_sourcing_role_brain_suggestions as open_row
          where open_row.id = open_id and open_row.status = 'open'
          for update skip locked;
          if not found then
            looked_again := true;
            continue;
          end if;
          insert into app.autonomous_sourcing_role_brain_suggestion_evidence (
            suggestion_id, role_id, decision_id, added_at
          )
          select open_id, due_role.due_id, added.decision_id, written_time
          from pg_catalog.unnest(group_row.group_decisions) as added(decision_id);
          added_total := added_total + group_total;
        elsif group_total >= policy_record.role_brain_suggestion_min_disagreements then
          new_id := pg_catalog.gen_random_uuid();
          insert into app.autonomous_sourcing_role_brain_suggestions (
            id, role_id, kind, subject_key, role_brain_version_id, policy_version_id,
            threshold, raised_at, created_at, updated_at
          ) values (
            new_id, due_role.due_id, group_row.group_kind, group_row.group_subject,
            approved_id, policy_record.id,
            policy_record.role_brain_suggestion_min_disagreements, written_time,
            written_time, written_time);
          insert into app.autonomous_sourcing_role_brain_suggestion_evidence (
            suggestion_id, role_id, decision_id, added_at
          )
          select new_id, due_role.due_id, added.decision_id, written_time
          from pg_catalog.unnest(group_row.group_decisions) as added(decision_id);
          raised_total := raised_total + 1;
          insert into app.audit_events (
            action, resource_type, resource_id, actor_kind, correlation_id, after_json,
            occurred_at
          ) values (
            'autonomous_sourcing.role_brain_suggestion_raised',
            'autonomous_sourcing_role_brain_suggestion', new_id,
            'system'::app.actor_kind, p_correlation_id,
            pg_catalog.jsonb_build_object(
              'roleId', due_role.due_id,
              'suggestionId', new_id,
              'kind', group_row.group_kind,
              'subjectKey', group_row.group_subject,
              'evidenceCount', group_total,
              'roleBrainVersionId', approved_id),
            written_time);
        end if;
      end loop;
    end if;

    if not looked_again then
      update app.autonomous_sourcing_role_brain_suggestion_checks as check_row set
        decision_count = live_count,
        role_brain_version_id = approved_id,
        checked_at = written_time
      where check_row.role_id = due_role.due_id;
    end if;

    return query select due_role.due_id, raised_total, added_total, out_of_date_total;
  end loop;
end
$function$;

comment on function private.raise_autonomous_sourcing_role_brain_suggestions(integer, uuid) is
  'PRO-650. The cron''s sweep. Looks at up to p_batch_size Roles with something new to read, under the Company, Role and Role Brain locks the cron''s visit takes and without waiting for any: marks open suggestions of an older approved version out_of_date, opens a suggestion where a subject has reached the policy''s threshold of uncited disagreements, and adds uncited decisions to the open suggestion of their subject. Answers one row per Role it looked at, with counts. Reads the Role Brain, never writes it; reads no prompt and calls no provider. Audit rows carry ids, codes and counts. Worker only.';

-- ---------------------------------------------------------------------------
-- 5. Web read
-- ---------------------------------------------------------------------------

-- The Role's open suggestions and its ten newest closed ones, as the Learnings
-- screen reads them. Every join carries the Role, so a suggestion, a citation or
-- a decision of another Role cannot appear. A cited decision shows what was decided
-- and why, with the Member's note, and never the person or the judgement's
-- evidence: no name, no profile, no link, no reading.
create function private.load_autonomous_sourcing_role_brain_suggestions(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  suggestions_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  brain_record app.role_brains%rowtype;
  approved_number integer;
  open_json jsonb;
  recent_json jsonb;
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

  policy_record := private.current_autonomous_sourcing_policy();
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  select version_row.version_number into approved_number
  from app.role_brain_versions as version_row
  where version_row.id = brain_record.latest_approved_version_id;

  with shown as (
    select suggestion_row.*,
      (suggestion_row.status = 'out_of_date'
        or (suggestion_row.status = 'open'
          and suggestion_row.role_brain_version_id
            is distinct from brain_record.latest_approved_version_id)) as shown_out_of_date
    from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
    where suggestion_row.role_id = p_role_id
  ),
  built as (
    select shown.status = 'open' as built_open,
      shown.raised_at as built_raised_at,
      coalesce(shown.resolved_at, shown.raised_at) as built_closed_at,
      shown.id as built_id,
      pg_catalog.jsonb_build_object(
        'suggestionId', shown.id,
        'kind', shown.kind,
        'status', shown.status,
        'lockVersion', shown.lock_version,
        'outOfDate', shown.shown_out_of_date,
        'roleBrainVersionNumber', (
          select version_row.version_number
          from app.role_brain_versions as version_row
          where version_row.id = shown.role_brain_version_id),
        'mustHave', case when shown.kind = 'approved_missing_must_have' then
          pg_catalog.jsonb_build_object(
            'stableKey', shown.subject_key,
            'text', coalesce((
              select item_row.display_text
              from app.role_brain_items as item_row
              where item_row.role_brain_version_id = shown.role_brain_version_id
                and item_row.stable_key = shown.subject_key
                and item_row.section = 'must_have'), shown.subject_key))
          end,
        'quickPick', case when shown.kind = 'rejected_meeting_all'
          then shown.subject_key end,
        'evidenceCount', (
          select pg_catalog.count(*)
          from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
          where evidence_row.suggestion_id = shown.id
            and evidence_row.role_id = p_role_id),
        'currentEvidenceCount', (
          select pg_catalog.count(*)
          from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
          where evidence_row.suggestion_id = shown.id
            and evidence_row.role_id = p_role_id
            and not exists (
              select 1
              from app.autonomous_sourcing_review_decisions as newer_row
              where newer_row.supersedes_decision_id = evidence_row.decision_id
                and newer_row.role_id = p_role_id)),
        'raisedAt', shown.raised_at,
        'resolvedAt', shown.resolved_at,
        'resolvedByName', (
          select coalesce(member_row.display_name, member_row.email::text)
          from app.members as member_row
          where member_row.id = shown.resolved_by_member_id),
        'decisions', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'decisionId', decision_row.id,
              'decision', decision_row.decision,
              'quickPicks', pg_catalog.to_jsonb(decision_row.quick_picks),
              'note', decision_row.note,
              'decidedAt', decision_row.decided_at,
              'judgeVerdict', decision_row.judge_verdict,
              'rejectSample', decision_row.reject_sample,
              'superseded', exists (
                select 1
                from app.autonomous_sourcing_review_decisions as newer_row
                where newer_row.supersedes_decision_id = decision_row.id
                  and newer_row.role_id = p_role_id))
            order by decision_row.decided_at desc, decision_row.id desc)
          from (
            select cited_row.*
            from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
            join app.autonomous_sourcing_review_decisions as cited_row
              on cited_row.id = evidence_row.decision_id
              and cited_row.role_id = evidence_row.role_id
            where evidence_row.suggestion_id = shown.id
              and evidence_row.role_id = p_role_id
            order by cited_row.decided_at desc, cited_row.id desc
            limit 20) as decision_row), '[]'::jsonb)) as built_json
    from shown
  )
  select
    coalesce((select pg_catalog.jsonb_agg(built.built_json
        order by built.built_raised_at desc, built.built_id desc)
      from built where built.built_open), '[]'::jsonb),
    coalesce((select pg_catalog.jsonb_agg(recent.built_json
        order by recent.built_closed_at desc, recent.built_id desc)
      from (
        select built.built_json, built.built_closed_at, built.built_id
        from built
        where not built.built_open
        order by built.built_closed_at desc, built.built_id desc
        limit 10) as recent), '[]'::jsonb)
  into open_json, recent_json;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'roleBrain', pg_catalog.jsonb_build_object(
      'approvedVersionId', brain_record.latest_approved_version_id,
      'approvedVersionNumber', approved_number,
      'editPending', brain_record.id is not null
        and brain_record.current_version_id
          is distinct from brain_record.latest_approved_version_id),
    'threshold', policy_record.role_brain_suggestion_min_disagreements,
    'open', open_json,
    'recent', recent_json);
end
$function$;

comment on function private.load_autonomous_sourcing_role_brain_suggestions(uuid, uuid, uuid) is
  'PRO-650. Reads a Role''s Role Brain suggestions for the Learnings screen: the approved version and whether an edit waits for approval, the policy''s threshold, the open suggestions and the ten newest closed ones, each with the must-have text of its own version or the quick pick, its evidence counts and up to 20 cited decisions with the Member''s note. An open suggestion of a version the approval has left behind reads as out of date before the sweep marks it. Outcomes: loaded, actor_forbidden, role_not_found. Active-Member-pair checked, web only. Shows no person, profile or reading evidence.';

-- ---------------------------------------------------------------------------
-- 6. Web command: dismiss or mark done
-- ---------------------------------------------------------------------------

-- A Member closes an open suggestion as dismissed or done. The suggestion is
-- looked up by its id and the Role together, so another Role's suggestion answers
-- not_found. The row is locked first, then a repeat of a finished call is answered
-- under that lock, so a retry reports what its first attempt did. A suggestion the
-- approved Role Brain version has left behind is closed as out_of_date instead and
-- the Member is told. Marking it done changes nothing else: the Role Brain is edited
-- on the Overview.
create function private.resolve_autonomous_sourcing_role_brain_suggestion(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_suggestion_id uuid,
  p_resolution text,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  status text,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  suggestion_record app.autonomous_sourcing_role_brain_suggestions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  approved_id uuid;
  request_scope text;
  request_hash text;
  written_time timestamptz := pg_catalog.transaction_timestamp();
  new_lock bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::text, null::bigint, false;
    return;
  end if;

  if p_role_id is null or p_suggestion_id is null or p_idempotency_key is null
    or p_correlation_id is null or p_resolution is null
    or p_resolution not in ('dismissed', 'done')
    or p_expected_lock_version is null or p_expected_lock_version < 0 then
    return query select 'invalid_request'::text, null::text, null::bigint, false;
    return;
  end if;

  if not exists (
    select 1 from app.roles as role_row where role_row.id = p_role_id
  ) then
    return query select 'role_not_found'::text, null::text, null::bigint, false;
    return;
  end if;

  select suggestion_row.* into suggestion_record
  from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
  where suggestion_row.id = p_suggestion_id
    and suggestion_row.role_id = p_role_id
  for update;
  if suggestion_record.id is null then
    return query select 'not_found'::text, null::text, null::bigint, false;
    return;
  end if;

  request_scope := 'autonomous_sourcing.role_brain_suggestion:' || p_suggestion_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'resolve_autonomous_sourcing_role_brain_suggestion',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'suggestionId', p_suggestion_id,
      'resolution', p_resolution,
      'expectedLockVersion', p_expected_lock_version)::text,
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
        is distinct from 'autonomous_sourcing_role_brain_suggestion' then
      return query select 'idempotency_conflict'::text, null::text, null::bigint, false;
      return;
    end if;
    return query select 'replayed'::text,
      idempotency_record.response_json ->> 'status',
      (idempotency_record.response_json ->> 'lockVersion')::bigint, true;
    return;
  end if;

  if suggestion_record.status <> 'open' then
    return query select 'already_resolved'::text, suggestion_record.status,
      suggestion_record.lock_version, false;
    return;
  end if;
  if suggestion_record.lock_version <> p_expected_lock_version then
    return query select 'stale'::text, suggestion_record.status,
      suggestion_record.lock_version, false;
    return;
  end if;

  select brain_row.latest_approved_version_id into approved_id
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  if suggestion_record.role_brain_version_id is distinct from approved_id then
    update app.autonomous_sourcing_role_brain_suggestions as suggestion_row set
      status = 'out_of_date',
      resolved_at = written_time,
      lock_version = suggestion_row.lock_version + 1,
      updated_at = written_time
    where suggestion_row.id = suggestion_record.id
    returning suggestion_row.lock_version into new_lock;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, request_id,
      correlation_id, after_json, occurred_at
    ) values (
      'autonomous_sourcing.role_brain_suggestion_out_of_date',
      'autonomous_sourcing_role_brain_suggestion', suggestion_record.id,
      'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
      p_correlation_id,
      pg_catalog.jsonb_build_object(
        'roleId', p_role_id,
        'suggestionId', suggestion_record.id,
        'kind', suggestion_record.kind,
        'subjectKey', suggestion_record.subject_key,
        'roleBrainVersionId', suggestion_record.role_brain_version_id,
        'approvedVersionId', approved_id),
      written_time);
    return query select 'out_of_date'::text, 'out_of_date'::text, new_lock, false;
    return;
  end if;

  update app.autonomous_sourcing_role_brain_suggestions as suggestion_row set
    status = p_resolution,
    resolved_at = written_time,
    resolved_by_member_id = p_actor_member_id,
    lock_version = suggestion_row.lock_version + 1,
    updated_at = written_time
  where suggestion_row.id = suggestion_record.id
  returning suggestion_row.lock_version into new_lock;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.role_brain_suggestion_resolved',
    'autonomous_sourcing_role_brain_suggestion', suggestion_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
    p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'suggestionId', suggestion_record.id,
      'kind', suggestion_record.kind,
      'resolution', p_resolution),
    written_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_role_brain_suggestion', suggestion_record.id,
    pg_catalog.jsonb_build_object(
      'outcome', 'resolved',
      'status', p_resolution,
      'lockVersion', new_lock),
    written_time, written_time, written_time + interval '24 hours');

  return query select 'resolved'::text, p_resolution, new_lock, false;
end
$function$;

comment on function private.resolve_autonomous_sourcing_role_brain_suggestion(uuid, uuid, uuid, uuid, text, bigint, uuid, uuid) is
  'PRO-650. A Member dismisses an open Role Brain suggestion or marks it done. Outcomes: resolved, replayed, already_resolved, stale, out_of_date, not_found for a suggestion of another Role, role_not_found, invalid_request, idempotency_conflict and actor_forbidden. A refused or repeated call writes nothing new; a suggestion left behind by the approved version is closed as out_of_date and says so. Writes no Role Brain row. Active-Member-pair checked, web only.';

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function private.protect_autonomous_sourcing_role_brain_suggestion()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_role_brain_disagreements(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.raise_autonomous_sourcing_role_brain_suggestions(integer, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.load_autonomous_sourcing_role_brain_suggestions(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.resolve_autonomous_sourcing_role_brain_suggestion(uuid, uuid, uuid, uuid, text, bigint, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.raise_autonomous_sourcing_role_brain_suggestions(integer, uuid)
to provena_worker;
grant execute on function private.load_autonomous_sourcing_role_brain_suggestions(uuid, uuid, uuid)
to provena_web;
grant execute on function private.resolve_autonomous_sourcing_role_brain_suggestion(uuid, uuid, uuid, uuid, text, bigint, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 8. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_role_brain_suggestions',
    'autonomous_sourcing_role_brain_suggestion_evidence',
    'autonomous_sourcing_role_brain_suggestion_checks'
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
      raise exception 'A Role Brain suggestion table is not locked down: %', table_name;
    end if;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
      where not trigger_row.tgisinternal
        and ((trigger_row.tgrelid =
            'app.autonomous_sourcing_role_brain_suggestions'::pg_catalog.regclass
          and trigger_row.tgname = 'autonomous_sourcing_role_brain_suggestions_protected')
        or (trigger_row.tgrelid =
            'app.autonomous_sourcing_role_brain_suggestion_evidence'::pg_catalog.regclass
          and trigger_row.tgname =
            'autonomous_sourcing_role_brain_suggestion_evidence_immutable'))) <> 2 then
    raise exception 'A Role Brain suggestion guard or immutability trigger is missing.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
        'app.autonomous_sourcing_role_brain_suggestions'::pg_catalog.regclass,
        'app.autonomous_sourcing_role_brain_suggestion_evidence'::pg_catalog.regclass,
        'app.autonomous_sourcing_role_brain_suggestion_checks'::pg_catalog.regclass)
      and not constraint_row.convalidated
  ) or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
        'app.autonomous_sourcing_role_brain_suggestions'::pg_catalog.regclass,
        'app.autonomous_sourcing_role_brain_suggestion_evidence'::pg_catalog.regclass,
        'app.autonomous_sourcing_role_brain_suggestion_checks'::pg_catalog.regclass)
      and constraint_row.contype in ('p', 'u', 'f', 'c')) <> 20 then
    raise exception 'A Role Brain suggestion constraint is missing or not validated.';
  end if;

  if (select policy_row.role_brain_suggestion_min_disagreements
      from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1) is distinct from 5 then
    raise exception 'Policy version 1 does not read 5 disagreements.';
  end if;

  if exists (
    select 1
    from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.raise_autonomous_sourcing_role_brain_suggestions(integer,uuid)', 'EXECUTE')
  ) or exists (
    select 1
    from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.load_autonomous_sourcing_role_brain_suggestions(uuid,uuid,uuid)'),
      ('private.resolve_autonomous_sourcing_role_brain_suggestion(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)')
    ) as doors(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE')
  ) then
    raise exception 'A Role Brain suggestion door is callable by the wrong runtime role.';
  end if;
  if not pg_catalog.has_function_privilege('provena_worker',
      'private.raise_autonomous_sourcing_role_brain_suggestions(integer,uuid)', 'EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web',
      'private.load_autonomous_sourcing_role_brain_suggestions(uuid,uuid,uuid)', 'EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web',
      'private.resolve_autonomous_sourcing_role_brain_suggestion(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)',
      'EXECUTE') then
    raise exception 'A runtime cannot call its Role Brain suggestion door.';
  end if;

  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.autonomous_sourcing_role_brain_disagreements(uuid,uuid)'),
      ('private.protect_autonomous_sourcing_role_brain_suggestion()')
    ) as helpers(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, helpers.signature, 'EXECUTE')
  ) then
    raise exception 'A Role Brain suggestion helper is callable by a runtime role.';
  end if;
end
$check$;

-- Purely additive for a deployed build: three new tables, one defaulted policy column
-- that no deployed door lists or returns, a function that nothing deployed calls, and
-- three new doors. The new web build reads and resolves through two of them and the new
-- worker build calls the sweep, so both runtime minimums move to this revision. Nothing
-- is dropped, renamed, re-signed or tightened, so the ledger floor stays put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261122093950', '20261117030958', null);

reset search_path;
reset role;

commit;
