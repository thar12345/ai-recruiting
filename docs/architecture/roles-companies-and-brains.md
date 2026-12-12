# Roles, Companies and Brains

## Members and access

- `app.members` holds the staff allowlist: normalized unique `email`,
  `auth_user_id` (null until first login), `status` (`active` or `revoked`),
  `added_by_member_id`, `revoked_by_member_id`, `lock_version`. A check pairs
  status with `revoked_at`.
- There is no role-based access control. Every active Member can read and act on
  every Company and Role. The only per-Member scoping is
  `roles.assigned_member_id`, which narrows Task visibility.
- Sign-in admission is the Supabase Auth hook `private.before_user_created`
  (`supabase/migrations/20260830094041_activate_auth_member_admission.sql`). It
  accepts only Google, a verified email and an email that matches an active
  Member whose `auth_user_id` is null or equal. Every other case is a 403.
- Every request rechecks `private.find_active_member`. The first login binds the
  Auth user through `private.bind_authenticated_member`, called from
  `apps/web/src/app/auth/callback/route.ts` via
  `packages/application/src/member-access.ts`.
- `private.load_acting_member` returns the acting Member's id and trimmed display
  name for an active `(member id, Auth user id)` pair, else `actor_forbidden`.
  It is web only and is read through `loadActingMember` in
  `packages/application/src/member-access.ts` (`ActingMemberPort`), so a caller
  that holds only the actor pair can name the Member without the email.
- A revoked Member cannot sign up, fails the per-request check and gets
  `actor_forbidden` from every door. Re-adding reactivates the Member and resets
  `auth_user_id`.
- Allowlist doors are `private.manage_member_add` and `private.manage_member_revoke`.
  Revoke refuses the last active Member. The web surface is
  `apps/web/src/features/settings/member-actions.ts`.
- Hosted bootstrap: `private.bootstrap_member` succeeds only when no active
  Member exists, or as a confirm when the email is the only active Member. It has
  no runtime grant. `scripts/members/bootstrap.ts` runs it as `provena_migrator`.
  For production it requires a GitHub Actions `workflow_dispatch` on the release
  branch and checks the project reference.
- Local Members come from the ignored allowlist file written by
  `scripts/members/local-members.ts`. Database and browser suites require zero
  active Members.

## Companies

- `app.companies`: `name`, unique `slug`, `primary_domain`, `status` (`active`,
  `archived`, paired with `archived_at`), `time_zone`, `business_calendar_code`,
  `created_by_member_id`, `lock_version`.
- Creation happens inline during Role intake or independently from the Companies
  register. During Role intake, the web calls
  `private.create_role_draft_with_company_and_suppressions`, which imports any
  do-not-contact entries and calls
  `private.create_role_draft_with_company_policy_and_job_description` as owner.
  The policy door also remains callable during rolling deployment. It records
  the Company's training opt-in in the same transaction and calls
  `private.create_role_draft_with_company_and_job_description` as owner, which
  derives the slug and refuses `company_already_exists` and `company_inactive`.
  That inner door has no runtime grant, so a web session cannot create a
  Company without a policy row.
- Standalone creation uses `private.create_company`, a web-only active-Member
  door. It reuses the inline slug helpers, refuses duplicate or inactive
  Companies and replays under the `company.create` idempotency scope. It calls
  `private.record_company_data_use_policy` and
  `private.start_company_brain_generation` in the same transaction. It creates
  no Role. The New company dialog and a confirmed `companies_create` proposal
  from the chat both reach it through `createCompany`
  (`packages/application/src/company-creation.ts`); the chat path is described in
  [agent-chat.md](agent-chat.md#approvals).
- A client's consent is a second caller. `private.accept_client_connection`
  calls `private.create_company` as owner with the inviting Member as the actor
  and the invite id as the idempotency key, so a Company created at consent is
  attributed to that Member and carries the invite's data-use choice. A name
  that matches another Company stops the connection for review instead of
  attaching to it. See [client-connect.md](client-connect.md#consent).
- The same transaction creates a `company_brains` row, a `generate-company-brain-v1`
  job run, the outbox event `provena/company-brain.generate.requested.v1` and an
  audit row. Company research therefore starts automatically.
- `app.company_data_use_policies` is the append-only history of whether a
  Company allows its decisions to be used to train a model. `training_use` is
  `allowed`, `denied` or `unknown`, `basis_code` is a closed list, and
  `effective_from` is never after `recorded_at`. A `company_data_use_policies_immutable`
  trigger rejects update and delete. `companies.current_data_use_policy_id`
  points at the policy in force, the row with the greatest `effective_from`.
- A Company with no policy row is `unknown`, and `unknown` is not allowed.
  `private.company_training_use_allowed_at(company_id, at)` returns true only
  when the policy in force at `at` is `allowed`. It never returns null and has
  no runtime grant, so only security definer doors call it. The training dataset reader
  and the judge replay read it, see [autonomous-sourcing-judge-replay.md](autonomous-sourcing-judge-replay.md).
- A new Company records its required opt-in, `allowed` or `denied` with basis
  `onboarding_clause`, in the creation transaction. An existing Company that
  predates the policy history starts `unknown`.
- `private.record_company_data_use_policy` appends a policy for an active
  Company under the Company `lock_version` and an idempotency scope.
  `private.load_company_data_use_policies` reads the history for the page.
  Neither writes an outbox event. The audit row carries identifiers and flags,
  never the document reference or note.
- `app.company_logos` holds at most one Member-uploaded logo per Company, keyed
  by `company_id`. The raster bytes sit in the `bytea` column `content`, not in
  a Storage bucket. Checks allow only PNG, JPEG or WebP of 1 to 262144 bytes
  and require the file signature to match the media type. SVG is refused
  because it can carry script. The row keeps a door-computed `sha256`, the
  uploading Member and its own `lock_version`, separate from the Company
  `lock_version`. Its backup disposition is `exported`.
- `private.upload_company_logo` stores or replaces the logo of an active
  Company. It locks the Company row, compares the logo `lock_version`, where
  null means the caller saw no logo, and replays under the idempotency scope
  `company.logo:<company>`. Its `company.logo.uploaded` audit row carries the
  media type, size, hash, version and a replaced flag, never the bytes.
  `private.load_company_logo` returns the bytes of an active Company's logo.
  Both doors are web only. An upload writes no outbox event and calls no
  provider.
- `packages/application/src/company-logo.ts` takes the media type from the
  file signature, never from the browser. The sniffing lives in
  `packages/domain/src/company-logo.ts`.
- Reads: `private.search_active_role_companies`, `load_company_identity`,
  `load_company_identity_by_id`, `load_company_overview`,
  `load_company_sending_infrastructure`, `load_company_roles`,
  `load_company_brain_state`. The search and the two identity reads return
  `logo_version`, null when the Company has no uploaded logo.
  `load_company_identity_by_id` has the shape and outcomes of
  `load_company_identity` but takes a Company id, and is web only.
- The Company avatar draws the uploaded logo, else the icon the browser loads
  from Google's favicon service by the Company's domain with no referrer, else
  initials. Nothing stores the icon. The URL is built in
  `apps/web/src/lib/company-logo-url.ts` and the source order is in
  `apps/web/src/features/companies/components/company-avatar.tsx`. The logo URL
  carries `logo_version`, so a replacement is fetched at once. On the Company
  page the avatar is the upload control, in
  `apps/web/src/features/companies/components/company-page-header.tsx`. It
  posts to `apps/web/src/features/companies/company-logo-actions.ts`.
- Web: `apps/web/src/features/companies/companies-page-data.ts` lists active
  Companies. The New company dialog is in
  `apps/web/src/features/companies/components/new-company-dialog.tsx`.
  It takes a name, optional domain and training opt-in, unchecked by default.
  It submits through `apps/web/src/features/companies/company-creation-actions.ts`
  and opens the created Company's page with research queued.
  The page `apps/web/src/app/(workspace)/companies/[companyId]/page.tsx`
  receives a slug in its `companyId` parameter and streams the Brain panel, the
  roles table, the training data use card, the Slack channel card and the
  operations slot. The card is `apps/web/src/features/companies/components/company-data-use-policy-card.tsx`
  and records through `apps/web/src/features/companies/data-use-policy-actions.ts`.
- Sending infrastructure combines the domain register and Company-owned connected
  mailboxes. Connect email creates an invitation without a Role assignment; the
  mailbox can later be attached through a Role's Add mailbox dialog. See
  [connection and assignment](outreach-and-sending.md#client-mailbox-connection).
- Company suppression accepts manual entries and Role intake CSV imports. See
  [outreach-and-sending.md](outreach-and-sending.md).
- `company_facts`, `company_headcount_history` and `company_funding_rounds` are
  not client Company data. They are keyed by provider company id and serve
  sourcing. See [sourcing.md](sourcing.md).

### Policies are global singletons

| Table                     | Holds                                                          |
| ------------------------- | -------------------------------------------------------------- |
| `app.slack_client_policy` | Client chase threshold in business days and a fixed time zone. |
| `app.sending_policy`      | Send window, weekdays, ramp, halt rates, release interval.     |
| `app.enrichment_policy`   | Reuse freshness, retry budget, call spacing, credit price.     |

None has a UI. They are migration-recreated in backups.

## Roles

- `app.roles`: `title`, `status` (`draft`, `active`, `paused`, `archived`),
  `hiring_manager_name`, `hiring_manager_email`, `scheduling_url` (must be
  `https`), `slack_channel_id`, `assigned_member_id`,
  `current_job_description_id`, `weekly_approval_target` (history in
  `app.role_target_events`), `time_zone` (required unless draft), `lock_version`,
  and lifecycle timestamps.
- Intake: `createRoleDraftAction` in
  `apps/web/src/features/roles/role-intake-actions.ts` parses exact form fields.
  `createDraftRole` in `packages/application/src/role-intake.ts` runs a
  preflight door (actor, Company, opt-in, idempotency replay and suppression
  import), resolves the job description URL outside any transaction, then writes
  in one transaction: the Role as `draft` assigned to the creator, the target
  event, an empty `role_brains` row, the job description version and any Company
  suppressions. See
  [outreach-and-sending.md#suppression](outreach-and-sending.md#suppression).
  The agent's `roles_create_draft` calls the same command for the focused
  Company. See [agent-chat.md](agent-chat.md#tools).
- `private.update_role_scheduling_url` edits the scheduling URL later, called by
  `apps/web/src/features/roles/role-scheduling-actions.ts`.
- A scheduling URL is an `https` booking page on cal.com, Calendly or their
  subdomains, a `calendar.app.google` short link, or a `calendar.google.com`
  appointment schedule page. Any other `calendar.google.com` page is a private
  calendar and is refused. `normalizeRoleSchedulingUrl` in
  `packages/domain/src/role-intake.ts` applies the rule and drops Google's
  `/u/<n>/` account segment; the intake and edit doors apply the same rule
  through `private.is_role_scheduling_url`. Only a cal.com or calendly.com link
  is turned into a personal booking link; a Google Calendar link stays as it is.
  See [booking-sync.md](booking-sync.md).
- `private.update_role_hiring_manager` sets, changes or clears the hiring
  manager name and email of a Role that is not archived, called by
  `apps/web/src/features/roles/role-hiring-manager-actions.ts` from the Role
  overview. `normalizeRoleHiringManager` in `packages/domain/src/role-intake.ts`
  holds the intake rules for both fields, and the door repeats the intake SQL
  checks. It compares the stored pair with the one the Member last saw and
  returns `conflict` when they differ, unless the stored pair already equals the
  new one. A replaced email loses the booking connect links that could still
  start a connection, as
  [booking-sync.md](booking-sync.md#connections) describes. Its audit row
  `role.hiring_manager_updated` lists the changed fields, never their values.
  Web only.
- Lifecycle: `draft` to `active` only through two doors, both web only.
  `private.activate_role_for_sourcing` is the Sourcing tab's. It refuses
  `company_inactive`, `role_inactive`, `time_zone_missing`,
  `role_brain_not_approved`, `strategy_not_approved` and `strategy_empty`. Stale
  expected ids return `conflict`. It stores the reviewed time zone.
  `private.activate_role` is the chat's, called by the confirmed
  `roles_propose_activation` proposal. A chat holds no strategy for a draft Role
  (the search tool refuses a draft, and a strategy is approved only inside the
  confirmed search), so the first door can never succeed there. It refuses the
  same states except the two strategy ones, locks Company, Role and Role Brain in
  that order, and answers `conflict` when the Role's lock version or the current
  Role Brain version is not the one the card showed. It stores the reviewed
  time zone, writes one `role.activated` audit row, and writes no strategy,
  outbox row, campaign or run. Its idempotency key is the proposal id, and a
  repeat of a finished activation answers `replayed` before any check of the
  Role as it is now. `private.load_role_activation` is its read: status, lock
  version, stored time zone, current Role Brain version and a readiness of
  `ready`, `company_inactive`, `not_draft`, `role_brain_not_approved` or
  `time_zone_missing`.
- Archive: the Archive card on the Overview tab opens a confirmation dialog and
  `archiveRoleAction` in `apps/web/src/features/roles/role-archive-actions.ts`
  calls `private.archive_role`. The door checks the active Member pair, locks the
  Company, the Role and its campaign, and returns a closed outcome. It refuses
  `outreach_in_flight` while a member is `pending_enrichment`, or
  `email_eligible` or `enrolled` on a launched or paused campaign. It refuses
  `intro_send_in_flight` while an intro send is claimed or ambiguous. A repeat
  returns `already_archived`. Otherwise it sets `released_at` on every live
  mailbox of the Role, archives the Role, and writes one `role.archived` audit
  row that holds the status and the released count only. Archive is permanent,
  and no command un-archives a Role. The chat reaches the same door and the same
  `archiveRole` command through the confirmed `roles_propose_archive` proposal,
  which adds no door; see [agent-chat.md](agent-chat.md#approvals).
- Archive triggers: `roles_archive_stops_campaign`,
  `roles_archive_withdraws_slack_submissions` and
  `roles_archive_refuses_inflight_intro`. They fire on the status change the
  door makes and stay as the backstop for any other writer.
- An archived Role stays readable. The Role Brain reads
  `private.load_role_brain_workspace`, `private.load_role_brain_diff_workspace`,
  `private.load_role_brain_approval`, `private.load_role_brain_generation_state`
  and `private.load_role_brain_diff_recovery_state` do not filter on
  `archived_at`, so the
  Overview renders with the Archived badge and no Archive card. Every Role Brain
  write door still refuses an archived Role.
- Dashboard: `private.load_roles_dashboard`, with filters from
  `packages/domain/src/role-dashboard.ts`. Health signals are `behind_target`
  against the weekly target and `overdue` for pending items.
- Workspace tabs under
  `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/` are Overview,
  Sourcing, Candidates and Outreach. Triage is a top-level feature. The
  Candidates tab opens with a live post-introduction progress section
  (`apps/web/src/features/roles/components/candidate-stages-section.tsx`). It
  lists introduced candidates from `private.load_role_candidate_stages` and
  records the next stage or the final outcome (hired, offer declined, rejected
  by client) through `recordCandidateStageAction`. A candidate at an outcome
  shows a caption and no action. Below it, the pipeline table lists every
  candidacy of the Role from `private.load_role_candidates_v3`
  (`apps/web/src/features/roles/role-candidates-data.ts`). One read returns the
  count of each of the 16 pipeline states and one page of 50 rows, so the
  filter chips and the rows cannot disagree. The state filter and the page live
  in the address (`state`, `candidatesPage`). A Found by column names the chat
  that found each candidate as text, never as a link. An import with no chat title
  reads "Import" and a candidacy no chat names reads "Not from a search". A
  candidacy whose stored `origin` is `autonomous_sourcing` shows the text tag
  "Autonomously sourced" in that column instead, whatever search holds it, and a
  candidacy of the default origin shows no tag
  (`apps/web/src/components/product/candidacy-origin-badge.tsx`). Rows are ordered by when the
  current state began, newest first. A refused read answers not found, and a
  failed read shows an unavailable notice, never an empty table. A candidate's
  name opens a read-only slide-over with the saved profile as the Sourcing card
  draws it and the candidacy's place in the pipeline: the stages in order with
  the current one marked, or the stages up to the ending that replaced the rest,
  and the state history. A stage the history shows the candidacy never entered,
  because the graph allows a shortcut, reads as skipped. The slide-over reads `private.load_role_candidate_detail_v3`
  through `GET /api/roles/[roleId]/candidates/detail` when it opens, and the open
  candidate lives in the address (`candidate`), so a link reopens it. A candidate
  of another Role reads as not found.
- Locking: `projectRoleReadiness` in `packages/domain/src/role-readiness.ts`
  locks tabs other than Overview unless `role_brains.current_version_id` equals
  `latest_approved_version_id`. The same condition, `projectSourcingUnlock`,
  holds chat search brief writes (see [agent-chat.md](agent-chat.md#tools)) and
  removes the start and continue links from the Sourcing landing for a Member who
  gets the chat.
- The publish checklist reads the Role's sending setup through
  `loadRoleOutreachSetup` in `apps/web/src/features/roles/role-workspace-data.ts`.
  A sendable mailbox satisfies the warmed-mailbox prerequisite using the same
  warm-up, health, usability and sender-identity checks as Outreach. If none is
  sendable, the prerequisite is incomplete. A failed read is unavailable without
  hiding the Role.

## Job description extraction

`packages/integrations/src/jd-extraction/` fetches a pasted URL. It makes no
model call. The constants are in `packages/integrations/src/jd-extraction/constants.ts`.

| Limit     | Value in code                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------- |
| Deadlines | Connect and total deadlines, five redirects at most.                                                  |
| Body      | Compressed and decompressed size caps, an output character cap, a URL length cap, a markup token cap. |
| Request   | GET, or for Notion a bounded JSON POST; fixed user agent, no cookies, no credentials.                 |

URL policy (`packages/integrations/src/jd-extraction/url-policy.ts`):

- `https` only. No userinfo, explicit ports, IP literals or credential-looking
  query names.
- Source families `google_docs` (rewritten to a text export), `greenhouse`,
  `lever`, `ashby`, `notion`, `generic`. A redirect to a login page fails as
  `login_required`.
- `notion` is a closed host list: one-label `*.notion.site`, `notion.so` and
  `www.notion.so`. A public Notion page is a JavaScript shell, so the reader
  sends a bounded JSON POST to `/api/v3/loadPageChunk` on the link's host (or
  `www.notion.so`) for the page id in the link, follows the cursor for at most
  four chunks, never follows a redirect, and renders the zod-validated block
  records to plain text. A page Notion will not serve anonymously fails as
  `login_required`.

Destination policy (`packages/integrations/src/jd-extraction/destination-policy.ts`):

- Every hop is resolved and private, reserved and loopback ranges are rejected.
- The connection is pinned to the vetted address with the hostname kept for SNI.

The web calls it synchronously, after the preflight door and before the write
transaction, so no provider call runs inside a transaction. The Create Role action
and the agent's `roles_create_draft` are the two callers. It is composed in one
file, `apps/web/src/server/job-description-resolver.ts`, enforced by
`scripts/architecture/verify-boundaries.ts`. Storage is
`app.job_description_versions` with `source_kind`, `source_url`, `pasted_text`,
`extracted_text`, `effective_text`, `fetch_status`, `fetch_error_code` and
`content_checksum`.

## Role Brain

A versioned, structured understanding of a Role extracted from an intake-call
transcript. Every AI item cites transcript lines. Sections are in
`packages/domain/src/role-brain-generation.ts`: `must_have`, `nice_to_have`,
`anti_pattern`, `target_company`, `target_background`, `salary_band`,
`location_rule`, `seniority`, `selling_point`.

| Stage              | Door or function                                                                                                                     | Notes                                                                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Transcript intake  | `private.record_role_transcript`, `authorize_intake_transcript_object`                                                               | Paste or upload to the private `intake-transcripts` bucket. Parser `packages/domain/src/role-brain-transcript.ts`.                                                                                           |
| Generation request | `private.request_role_brain_generation`                                                                                              | Explicit Member action in `apps/web/src/features/roles/role-brain/generation-actions.ts`.                                                                                                                    |
| Worker             | `generate-role-brain-v1` and the `claim_`, `complete_`, `fail_`, `dead_letter_role_brain_generation` doors                           | `groundRoleBrainGeneration` resolves line numbers to evidence ids.                                                                                                                                           |
| Review and approve | `edit_role_brain_v2`, `approve_role_brain`, `load_role_brain_approval_v2`                                                            | An edit writes a `human_edit` version with its seniority band. Approval writes `role_brain_approvals`, sets `latest_approved_version_id` and requests the first campaign copy draft in the same transaction. |
| Refinement         | `request_role_brain_diff`, `claim_`, `complete_`, `fail_role_brain_diff`, `decide_role_brain_diff_proposal`, `apply_role_brain_diff` | A new transcript against the current version yields change sets and proposals. Applying creates a new version.                                                                                               |

Autonomous sourcing suggests changes to the Role Brain and never makes them. A sweep raises
a suggestion when the Members keep disagreeing with the judge in one way. A Member acts on it
by editing the Role Brain through `edit_role_brain_v2` and approving the version, which are
web only. The worker cannot call either door, and no suggestion door writes a
Role Brain table. See
[autonomous-sourcing-role-brain-suggestions.md](autonomous-sourcing-role-brain-suggestions.md).

The brief snapshot reads the approved current Role Brain version, the current Company Brain version and the
client stage through `private.load_autonomous_sourcing_brief_inputs`, which only reads and is worker only.
It reads the sections `must_have`, `nice_to_have`, `anti_pattern`, `target_background`, `seniority`,
`location_rule` and `target_company` of the Role Brain and `what_they_do`, `customers_and_business_model`,
`stage_and_funding` and `growth_and_momentum` of the Company Brain. The save door takes the Role Brain and
Company Brain rows for share, so an approval and a save cannot both pass. See
[autonomous-sourcing-brief.md](autonomous-sourcing-brief.md).

A second, separate Role Brain store holds the Context Role Brain. `build-context-brain-v1`
composes its versions from the checked Role facts of the Role's job description, transcripts
and other client items, and a version goes live when it is written, with its seniority band,
without approval. Nothing reads that store yet. The Role Brain above, its approval gate and
every consumer of an approved Role Brain are unchanged, and a Context Role Brain build
neither reads nor writes `role_brains`, `role_brain_versions` or their items. See
[context-brain-builds.md](context-brain-builds.md).

The Role page records a transcript and requests extraction as two Member actions.
The chat's transcript card is a second caller of the same doors:
`submitRoleTranscriptForExtraction`
(`packages/application/src/role-brain-transcript-extraction.ts`) records the
transcript, then requests a first generation when the Role has no current Role
Brain and a refinement comparison when it has one, so a chat submit never fails
the generation door's refusal of a Role that already has a Role Brain. Both
callers share the paste and upload parsing in
`apps/web/src/features/roles/role-brain/transcript-submission.ts`. The chat path
is described in [agent-chat.md](agent-chat.md#tools); approval stays on the
Role's page.

### Seniority band

A version carries a seniority band in `role_brain_versions.seniority_band_json`. It is a
column of the immutable version and not a section, so the Seniority section stays free text
with evidence. The column is null or exactly four keys.

| Key                    | Value                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| `levelMin`, `levelMax` | `junior`, `mid`, `senior`, `lead`, `manager`, `director` or `executive`, min not above max |
| `yearsMin`, `yearsMax` | Whole years from 0 to 50, min not above max                                                |

The domain type and check are in `packages/domain/src/role-brain-seniority-band.ts`. The form
schema is `roleBrainSeniorityBandSchema` in `packages/contracts/src/role-brain-generation.ts`.
`private.role_brain_seniority_band_is_valid` backs the column's check and has no runtime
grant. Staff and principal titles are not levels; code that compares a title with a band reads
them as lead. The card shows the years as years of experience.

- `private.edit_role_brain_v2` takes the band beside the nine-section snapshot. A change of
  the band alone creates a version, and the request hash and the version's checksum cover the
  band. The audit row records whether the band changed.
- `private.edit_role_brain` stays as a wrapper that carries the band of the version being
  edited, for a build that does not send one.
- `private.apply_role_brain_diff` copies the base version's band into the new version.
- The generation writes none, so a regenerated draft has no band until a Member sets one.
- `private.load_role_brain_approval_v2` returns the band of the current version.
- The Seniority section's edit dialog sets the band, all four values or none, and the card
  shows it under the section or says that none is set.
- Autonomous sourcing is not switched on while the current version has none, and no cycle or
  Member-requested target list build starts while the approved version has none. See
  [autonomous-sourcing.md](autonomous-sourcing.md#readiness-rule).

Storage: `role_brains` (pointers), `role_brain_versions`, `role_brain_items`
(`origin_kind` `ai_extracted` or `human_authored`), `role_brain_item_evidence`,
`role_brain_approvals`. The adapters are
`packages/integrations/src/role-brain/openai-role-brain.ts` and
`openai-role-brain-diff.ts`. See [ai-platform.md](ai-platform.md).

`private.load_agent_role_brief` reads a Role's Brain and job description as
bounded text for the agent: the latest approved Role Brain version, else the
current one, the Company's current Brain version and the current job description.
It returns no transcript line, speaker, evidence excerpt, source URL, hiring
manager or scheduling link. It returns at most 80 items a Brain, each Brain
section in the product's own section order, and reads each item 256 characters
and the job description 256 characters past the 600 and 8,000 a model reads. The
agent tool masks personal data in that text and only then cuts it, so an address
or number that straddles the cut is masked whole; each item and the job
description say whether the door cut them. It is web only and is read through
`loadAgentRoleBrief` in `packages/application/src/agent-role-brief.ts`.

Consumers: role activation and tab gating, sourcing chat source lines, the
campaign copy draft (`campaign_copy_drafts.role_brain_version_id`), submission
pinning, the triage reply drafter's selling points, and the talent role brief,
which reads the approved version only and writes nothing
(`private.talent_role_brief_inputs`, see
[talent-intelligence.md](talent-intelligence.md)).

## Company Brain

Web-researched, source-cited knowledge about a client Company. Sections are in
`packages/domain/src/company-brain.ts`: `what_they_do`,
`customers_and_business_model`, `competitor`, `technology_and_engineering`,
`stage_and_funding`, `growth_and_momentum`, `founders_and_team`,
`selling_point`. Coverage per section is `supported` or `unknown`.
The stored contract retains `talent_source` for historical compatibility.
The research prompt leaves that slot unknown. The panel and editor omit it;
an unrelated edit preserves its saved contents.

- Storage: `company_brains`, `company_brain_versions`, `company_brain_items`,
  `company_brain_sources` (url, title, publisher, excerpt, checksum). There is no
  approval step.
- Context Brain: a second, separate store for a Company's knowledge. `build-context-brain-v1`
  reads the current version, items and sources of these tables without locking or changing
  them and composes a new Context Brain version from them and from client context.
  Nothing in the current app reads that store. See
  [context-brain-builds.md](context-brain-builds.md).
- Client stage: a Company's headcount, growth, funding round and total funding are
  structured data in `app.client_company_stages`, read after a Brain job by the step
  `capture-client-stage` or entered by a Member on the Company page. Autonomous
  sourcing compares every company it searches with them. See
  [autonomous-sourcing-company-stage.md](autonomous-sourcing-company-stage.md).
- Contract: research populates eight sections with up to ten source-cited items
  per section. The wire and storage contract retains the retired talent slot.
  Historical five-section versions remain readable and editable.
  Refresh can add missing sections while preserving human-edited sections.
  Contract validation is in `packages/contracts/src/company-brain-research.ts`.
- Grounding: `groundCompanyBrainResearch` requires every item citation to match
  provider-recorded source authority or the front page of a recorded site.
  Nine-section strict JSON includes completed search/open/find action URLs and
  validated native citation annotations on completed output messages; annotation
  authority also requires a completed hosted search. Model JSON URLs alone grant
  no authority. Membership proves neither page opening nor factual accuracy.
  Known analytics-only query aliases resolve to the actual recorded URL, keeping
  its host, path and content parameters. Historical research keeps exact matching.
  An admitted site front page uses its host as title. URL and title validation
  precedes duplicate coalescing; the first valid observation supplies the title.
  Duplicate item citations and obvious personal data remain invalid.
- Adapter: `packages/integrations/src/company-brain/openai-company-brain.ts`,
  one Responses call with hosted `web_search` required. Immutable schema metadata
  can select native text with nine named headings and cited bullets. A
  deterministic parser binds each provider annotation to its containing bullet,
  strips validated citation markers and returns the existing section-item JSON.
  Native parsing requires a completed web search or safe page action. Its source
  URLs come from those annotations, not model-authored links or another bullet's
  citations. Normalized duplicate annotation URLs coalesce. Unknown sections remain explicit. Unmarked prompt
  schemas retain strict JSON output. Grounding, persistence and display use the
  same internal contract. There is no separate composition or AI review call.
- Paths: automatic on Company creation; manual `start_company_brain_generation`
  and `retry_company_brain_generation`; manual `request_company_brain_refresh`;
  `edit_company_brain` takes a full source-free snapshot
  (`packages/domain/src/company-brain-edit.ts`).
- Worker `generate-company-brain-v1` serialises per Company.
- Scheduled refresh: `enqueue-due-company-brain-refreshes-v1` calls
  `private.enqueue_due_company_brain_refreshes`. A refresh is due one calendar
  month after the last machine research
  (`packages/domain/src/company-brain-refresh.ts`), with a monthly bucket dedupe.
  A refresh keeps human-edited sections.
- Full regeneration: `scripts/operators/company-brain-regeneration.ts` calls
  `private.prepare_company_brain_regeneration` as `provena_release_operator`.
  Production invocation is manual through
  `.github/workflows/company-brain-regeneration.yml`. It requires an immutable
  merged candidate with successful CI and Database runs, verifies the production
  target, and shares the release lane.
  Inspection returns identifiers, outcomes and the lock version. A confirmed request
  checks the active Member pair, Company, expected version and lock, and refuses
  another active research job. It records an idempotent request and audit event,
  then queues the existing worker through the same outbox event. The job keeps
  `trigger_kind = manual_refresh` and `input_json.researchMode = full_regeneration`;
  a terminal refresh retry carries that mode forward.
- Regeneration researches every active section from the Company name and domain,
  without passing the old Brain content to the provider. A nonempty, grounded
  native result creates a new version containing only the fresh research;
  unsupported sections become unknown rather than retaining prior human edits.
  Publication requires the original current-version pointer and lock version,
  as well as the worker claim and live lease. The previous versions and their
  references remain intact. An empty result records `no_change` and leaves the
  current version in place.
- Dispatch: the A3 partition in
  `apps/workflows/src/inngest/company-brain-outbox-dispatcher.ts` is filtered to
  the generate event. `enforce_company_brain_outbox_causation` requires retry and
  recovery rows to carry a `causation_id` pointing at the prior row.
- Failure: a refusal or invalid output keeps the current Brain. A stale result
  after a human edit loses to the human version. A provider failure raises a
  `provider_failure` operator task.
- Web: `apps/web/src/features/company-brain/` actions start, retry, refresh and
  edit, each with an idempotency key and optimistic lock. The panel presents
  section headings, bullet items, coverage labels and each item's source links.
- Consumers: sourcing chat lines, campaign copy (refuses `company_brain_pending`
  while research runs), the triage drafter summary, role activation, and the
  agent chat tool `companies_get_brain`, which reads it through
  `private.load_company_brain_state` for a Company with or without Roles and
  gives the model masked text without sources. These consumers read the saved
  Company Brain. Role Brain generation receives only transcript lines.

## Tasks

- `app.operator_tasks`: `type` (role_request_alert, post_approval_intro,
  pending_client_chase, manual_triage, provider_failure, sending_attention,
  slack_channel_unhealthy, submission_delivery_failed, client_passed,
  linkedin_sender_disconnected), `status`
  (`open`, `completed`, `dismissed`) and a `dedupe_key` unique while open.
- Only the system creates tasks, inside doors and workers. Members can dismiss
  and restore in `apps/web/src/features/tasks/tasks-actions.ts`. Completion is
  done by the system when the work resolves.
- `private.slack_task_is_visible` shows five types, only where the Role is
  unassigned or assigned to the viewer. `load_operator_tasks` returns open tasks
  and tasks dismissed within a bounded window. `count_open_operator_tasks` feeds the nav badge.
- `/tasks` reads two gated sources. Slack tasks need
  `SLACK_CLIENT_APPROVAL_ENABLED`. LinkedIn sender tasks need the HeyReach key
  and workspace, and use their own doors and visibility. See
  [linkedin-sender-incidents.md](linkedin-sender-incidents.md#tasks-source).
- `/tasks` and its badge are hidden only when both sources are closed.

## Settings

`/settings` is read-only except the Member allowlist. Loaders in
`apps/web/src/features/settings/`:

| Loader                              | Shows                                     |
| ----------------------------------- | ----------------------------------------- |
| `settings-member-data.ts`           | Member allowlist, add and revoke actions. |
| `settings-connection-data.ts`       | Sending provider connection.              |
| `settings-enrichment-data.ts`       | Enrichment connection and credit figures. |
| `settings-crust-capability-data.ts` | Crust endpoint capability badges.         |
| `settings-sending-health-data.ts`   | Mailboxes and sending health.             |
| `settings-slack-data.ts`            | Slack workspace connection and channels.  |

## Seed data

`pnpm db:seed` (`scripts/seed/seed.ts`) runs after `pnpm local:setup`. It refuses
any topology but verified local Supabase, writes as `provena_migrator` in one
transaction and is a no-op when seeded. The pure fixture is
`scripts/seed/fixture.ts` with label-derived v5 UUIDs: one revoked Member, one
Company with a Brain, an active Role with an approved Role Brain, sending
infrastructure, a campaign, suppressions, and candidates walked through the real
pipeline including a Ready pool. Reference data is in
`supabase/seeds/00_reference.sql` and `supabase/seeds/90_development.sql`.

## Known gaps

- No product command pauses or resumes a Role. `paused` is only read, and chat
  says pausing is not available. No command un-archives a Role.
- No command archives a Company or changes its time zone.
- `role_requests` and the `role_request_alert` task have no producer after the
  baseline migration.
- `provider_failure`, `sending_attention` and `manual_triage` tasks are written
  but not shown on `/tasks`.
