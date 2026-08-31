begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- PRD V1-INT-14: the weekly approval target defaults to the top of the range the
-- contract sells, not the bottom.
alter table app.roles
  alter column weekly_approval_target set default 5;

-- PRD V1-TRI-2: the Auto-reply label is removed. V1 sends to personal addresses,
-- which do not run out-of-office autoresponders, so the category was empty by
-- construction. The enum is rebuilt rather than left with a dead value: the
-- baseline is dormant, so this is the last cheap moment to do it, and a value no
-- code may produce is a value someone eventually produces by accident.
do $reply_label_guard$
begin
  if exists (
    select 1 from app.replies
    where predicted_label::text = 'auto_reply'
       or current_label::text = 'auto_reply'
  ) or exists (
    select 1 from app.reply_label_events
    where from_label::text = 'auto_reply'
       or to_label::text = 'auto_reply'
  ) then
    raise exception using
      errcode = 'raise_exception',
      message = 'auto_reply rows exist and must be re-labelled before this migration',
      hint = 'Re-label them to other; the label is being removed by PRD V1-TRI-2.';
  end if;
end
$reply_label_guard$;

create type app.reply_label__new as enum (
  'interested',
  'not_interested',
  'other'
);

alter table app.replies
  alter column predicted_label type app.reply_label__new
    using predicted_label::text::app.reply_label__new,
  alter column current_label type app.reply_label__new
    using current_label::text::app.reply_label__new;

alter table app.reply_label_events
  alter column from_label type app.reply_label__new
    using from_label::text::app.reply_label__new,
  alter column to_label type app.reply_label__new
    using to_label::text::app.reply_label__new;

drop type app.reply_label;
alter type app.reply_label__new rename to reply_label;

grant usage on type app.reply_label to provena_web, provena_worker, provena_backup;

-- PRD V1-TRI-22/23: Decline and Not Interested both require a reason, and the two
-- reasons are different kinds. Decline records CPL judgment; Not Interested
-- records what the candidate said. The Feedback Event's existing actor_kind
-- already separates a member from a person, so the source distinction needs no
-- new column -- only the two kinds, and the reason requirement extended to them.
-- Keeping them apart matters downstream: "too senior for this role" is a
-- targeting error to correct, while "the comp is below my band" is the market
-- talking, and a V2 learning loop that averages them tunes sourcing on reasons
-- that were never about fit.
alter table app.feedback_events
  drop constraint feedback_events_reason_check;

create type app.feedback_kind__new as enum (
  'cpl_rejection',
  'client_pass',
  'strategy_edit',
  'reply_label_correction',
  'manual_note',
  'triage_decline',
  'candidate_not_interested'
);

alter table app.feedback_events
  alter column kind type app.feedback_kind__new
    using kind::text::app.feedback_kind__new;

drop type app.feedback_kind;
alter type app.feedback_kind__new rename to feedback_kind;

grant usage on type app.feedback_kind
  to provena_web, provena_worker, provena_backup;

alter table app.feedback_events
  add constraint feedback_events_reason_check check (
    kind not in (
      'cpl_rejection',
      'client_pass',
      'strategy_edit',
      'triage_decline',
      'candidate_not_interested'
    )
    or coalesce(pg_catalog.btrim(reason_code), '') <> ''
    or coalesce(pg_catalog.btrim(reason_text), '') <> ''
  );

-- A candidate's own words are recorded as a person actor, never as a member.
-- Without this, a CPL-entered paraphrase and the candidate's stated reason are
-- indistinguishable once written.
alter table app.feedback_events
  add constraint feedback_events_candidate_reason_source_check check (
    kind <> 'candidate_not_interested' or actor_kind = 'person'
  );

-- PRD V1-TRI-6: Decline and Not Interested are not two names for one action.
-- Suppression is the whole difference, so the outcome is recorded explicitly
-- rather than inferred later from the presence of a suppression row.
alter table app.replies
  add column close_outcome text,
  add constraint replies_close_outcome_check check (
    close_outcome is null
    or close_outcome in ('submitted', 'declined', 'not_interested')
  ),
  add constraint replies_close_outcome_status_check check (
    close_outcome is null or triage_status = 'handled'
  );

-- PRD V1-REV-11: the review card shows a profile photo. Crustdata's documented
-- search output names no image field, so this stays nullable and the card falls
-- back to an initial-based placeholder; see the integration readiness dossier.
alter table app.people
  add column photo_url text,
  add constraint people_photo_url_check check (
    photo_url is null or pg_catalog.btrim(photo_url) <> ''
  );

-- PRD V1-REV-11/12/13: review evidence is read from the snapshot captured at
-- surface time, never from a live provider call. evidence_scope records which of
-- the two paid Crustdata calls produced this snapshot, because the Tier-1 gate on
-- profile enrichment (V1-REV-13) is a cost control and must be auditable: a
-- search-scoped snapshot cannot be expected to carry honors or summary text.
alter table app.person_profile_snapshots
  add column photo_url text,
  add column evidence_scope text not null default 'search',
  add constraint person_profile_snapshots_photo_url_check check (
    photo_url is null or pg_catalog.btrim(photo_url) <> ''
  ),
  add constraint person_profile_snapshots_evidence_scope_check check (
    evidence_scope in ('search', 'profile_enrich', 'import')
  );

-- PRD V1-REV-13: standout signals. The AI selects facts already present in the
-- profile; it does not author prose. source_field is not null on purpose -- a
-- highlight that cannot name the profile field it came from cannot be stored,
-- which makes "selection, not authorship" a schema guarantee rather than a
-- prompt instruction. A fabricated highlight is the one thing on the card a CPL
-- is most likely to repeat to a client.
create table app.person_highlights (
  id uuid not null default pg_catalog.gen_random_uuid(),
  person_id uuid not null,
  person_profile_snapshot_id uuid not null,
  ai_run_id uuid,
  label text not null,
  source_field text not null,
  display_order smallint not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint person_highlights_pkey primary key (id),
  constraint person_highlights_snapshot_order_key unique (
    person_profile_snapshot_id,
    display_order
  ),
  constraint person_highlights_person_fkey foreign key (person_id)
    references app.people (id),
  constraint person_highlights_snapshot_fkey
    foreign key (person_profile_snapshot_id)
    references app.person_profile_snapshots (id),
  constraint person_highlights_ai_run_fkey foreign key (ai_run_id)
    references app.ai_runs (id),
  constraint person_highlights_label_check check (
    pg_catalog.btrim(label) <> ''
  ),
  constraint person_highlights_source_field_check check (
    pg_catalog.btrim(source_field) <> ''
  ),
  constraint person_highlights_display_order_check check (display_order >= 0)
);

create index person_highlights_person_idx
  on app.person_highlights (person_id);

-- PRD V1-INT-26/27: company facts are persisted locally so the review queue never
-- waits on a provider call, and refreshed monthly. Keyed by source on purpose,
-- for three separate obligations that all point the same way: the refresh must
-- update machine-sourced fields without touching a CPL edit; the Company Brain's
-- shape stays fixed regardless of where a fact came from; and Crunchbase's Data
-- Access Terms require every copy to be destroyed within ten days of
-- termination, which a single delete on this table can satisfy without
-- destroying the CPL's own work.
create type app.company_fact_source as enum (
  'crunchbase',
  'web_research',
  'member'
);

grant usage on type app.company_fact_source
  to provena_web, provena_worker, provena_backup;

create table app.company_profile_facts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  source app.company_fact_source not null,
  external_company_id text,
  logo_url text,
  primary_industry text,
  headcount integer,
  founded_on date,
  funding_stage text,
  last_funding_amount_cents bigint,
  last_funding_currency text,
  last_funding_on date,
  investor_names text[],
  facts_json jsonb,
  retrieved_at timestamptz,
  refreshed_at timestamptz,
  refreshed_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_profile_facts_pkey primary key (id),
  constraint company_profile_facts_company_source_key unique (company_id, source),
  constraint company_profile_facts_company_fkey foreign key (company_id)
    references app.companies (id),
  constraint company_profile_facts_member_fkey
    foreign key (refreshed_by_member_id) references app.members (id),
  constraint company_profile_facts_headcount_check check (
    headcount is null or headcount >= 0
  ),
  constraint company_profile_facts_funding_amount_check check (
    last_funding_amount_cents is null or last_funding_amount_cents >= 0
  ),
  constraint company_profile_facts_funding_currency_check check (
    last_funding_currency is null or last_funding_currency ~ '^[A-Z]{3}$'
  ),
  constraint company_profile_facts_logo_url_check check (
    logo_url is null or pg_catalog.btrim(logo_url) <> ''
  ),
  -- A provider-sourced row must say when it was retrieved; a member edit must
  -- not pretend to be one.
  constraint company_profile_facts_provenance_check check (
    (source = 'member' and retrieved_at is null and external_company_id is null)
    or (source <> 'member' and retrieved_at is not null)
  ),
  constraint company_profile_facts_member_attribution_check check (
    source <> 'member' or refreshed_by_member_id is not null
  )
);

create index company_profile_facts_source_idx
  on app.company_profile_facts (source);

-- PRD V1-OUT-28: the client-reviewed gate. The reviewed version is a pointer
-- rather than a boolean, which is what makes "editing a step clears it" a
-- property of the data instead of a trigger someone can forget: a new version
-- has a new id, so it no longer matches, and launch is refused. No email leaves
-- the campaign until a named member has reviewed the exact version being sent.
alter table app.campaigns
  add column client_reviewed_version_id uuid,
  add column client_reviewed_by_member_id uuid,
  add column client_reviewed_at timestamptz,
  add constraint campaigns_client_reviewed_version_fkey
    foreign key (client_reviewed_version_id)
    references app.campaign_versions (id),
  add constraint campaigns_client_reviewed_member_fkey
    foreign key (client_reviewed_by_member_id) references app.members (id),
  add constraint campaigns_client_review_completeness_check check (
    (client_reviewed_version_id is null
      and client_reviewed_by_member_id is null
      and client_reviewed_at is null)
    or (client_reviewed_version_id is not null
      and client_reviewed_by_member_id is not null
      and client_reviewed_at is not null)
  ),
  add constraint campaigns_launch_requires_client_review_check check (
    status not in ('launched', 'paused')
    or (
      client_reviewed_version_id is not null
      and client_reviewed_version_id = launched_version_id
    )
  );

-- New product tables join the default-deny baseline: RLS on, every privilege
-- revoked, and only the backup role may read.
do $product_table_security$
declare
  table_name text;
begin
  foreach table_name in array array[
    'person_highlights',
    'company_profile_facts'
  ]
  loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security',
      table_name
    );
    execute pg_catalog.format(
      'revoke all privileges on table app.%I from public, anon, authenticated, service_role, authenticator, provena_web, provena_worker, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on table app.%I to provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'create policy %I on app.%I as permissive for select to provena_backup using (true)',
      table_name || '_backup_select',
      table_name
    );
  end loop;
end
$product_table_security$;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260830224500',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
