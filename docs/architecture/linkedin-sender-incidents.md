# LinkedIn sender incidents

A sender incident records one episode of a definite LinkedIn sender disconnect
and routes its recovery to one owning Member. It feeds a gated Tasks source, the
Company page and the Role Outreach tab. It grants no sending authority and
changes no sender, Role binding or hold.

Account connection, health readback and the sender lifecycle are described in
[linkedin-outreach.md](linkedin-outreach.md). The Slack Tasks source is described
in [roles-companies-and-brains.md](roles-companies-and-brains.md#tasks).

## Components

| Layer                      | File                                                                           |
| -------------------------- | ------------------------------------------------------------------------------ |
| Task kind                  | `packages/domain/src/linkedin-sender-tasks.ts`                                 |
| Read and command contracts | `packages/application/src/linkedin-sender-tasks.ts`                            |
| Repository                 | `packages/database/src/linkedin-sender-tasks-repository.ts`                    |
| Tasks gate                 | `apps/web/src/features/tasks/linkedin-tasks-runtime.server.ts`                 |
| Task dismiss and restore   | `apps/web/src/features/tasks/linkedin-task-actions.ts`                         |
| Task card                  | `apps/web/src/features/tasks/components/linkedin-sender-task-card.tsx`         |
| Company reads              | `apps/web/src/features/companies/company-linkedin-incident-data.ts`            |
| Claim and reassign         | `apps/web/src/features/companies/company-linkedin-incident-actions.ts`         |
| Company card               | `apps/web/src/features/companies/components/company-linkedin-senders-card.tsx` |
| Reconnect form             | `apps/web/src/features/outreach/components/client-linkedin-setup-card.tsx`     |
| Members summary link       | `apps/web/src/features/outreach/components/linkedin-members-summary.tsx`       |

## Incident lifecycle

1. Health and attempt settlement write the `linkedin_sender_accounts` status
   under the account row lock.
2. The trigger `linkedin_sender_accounts_incident_status` runs after an update of
   `status` or `verified_at`. Its function is
   `private.linkedin_sender_incident_on_status`.
3. A `disconnected` status opens the next episode when the account has no
   unresolved one. `opened_by` records the health or attempt path. The same
   transaction creates one `linkedin_sender_disconnected` task assigned to the
   owner and writes an audit event.
4. `restricted`, `unknown` and claim-time states open nothing. A repeated
   `disconnected` write inside an open episode is a no-op.
5. A `connected` status with an advanced `verified_at` resolves the open episode
   with `verified_reconnected`. The same statement completes its task whether
   the task is open or dismissed, and audits both changes.
6. A later definite disconnect opens a new episode with a new task.

`private.backfill_linkedin_sender_incidents` runs once inside the migration. It
opens an episode and task for every account already `disconnected` without an
unresolved episode, with `opened_by` set to `backfill`. No runtime role can call
it.

## Ownership

- A new episode inherits the owner of the account's newest earlier episode.
  The first episode falls back to the account's `owner_member_id`, the CPL who
  set the account up.
- `private.change_linkedin_sender_incident_owner` performs an explicit claim
  (the target is the actor) or reassignment of an unresolved incident.
- The door compares `owner_lock_version`, records an actor-scoped idempotency
  receipt and audits the change. A stale version returns `state_conflict`.
- The target must be an active Member bound to an auth user. Naming the current
  owner returns `unchanged` with no version bump or audit.
- A change moves the incident owner and the task assignment. It never rewrites
  the account's `owner_member_id`. The changed owner carries into later episodes
  through inheritance.
- Incident and task documents report whether the owner is still an active
  auth-bound Member.

## Tasks source

- `/tasks` reads two sources. Slack tasks open with
  `SLACK_CLIENT_APPROVAL_ENABLED`. LinkedIn sender tasks open when
  `HEYREACH_API_KEY` and `HEYREACH_WORKSPACE_ID` are both configured.
- The LinkedIn gate is not a sending gate. Unreadable configuration keeps it
  closed.
- A task is visible to the incident owner and to the CPL of a non-archived Role
  bound to the sender or holding enrollments through it.
  `private.linkedin_sender_task_is_visible` has no roleless or global branch.
- Slack visibility, loading and dismissal stay on their own doors. The Slack
  doors never return LinkedIn tasks, and the LinkedIn doors never return Slack
  tasks.
- The page lists open tasks and tasks dismissed within seven days. A failed
  source shows as unavailable beside the other source's tasks.
- Dismissal changes task status only. It never resolves the incident, changes
  the owner or clears holds, and it never re-creates the task within the episode.
- Restore reopens a dismissed task within seven days. It refuses once verified
  reconnection resolved the episode.

The shell badge and the chat waiting group sum both sources through
`apps/web/src/components/product/shell-badge-reads.server.ts`. With both sources
open, a failed read makes the count unavailable rather than smaller.

## Recovery surfaces

- The Company page lists unresolved incidents for an active Company with the
  owner, affected Roles and eligible owners. Any active Member with Company
  access can read it and claim or reassign.
- Each document names a reconnect Role. It prefers a Role currently bound to the
  sender, then one assigned to the viewer.
- The Role Outreach tab reads the unresolved incident affecting the Role,
  preferring its current sender. The Members summary links a
  `sender_unavailable` hold to the Role's setup card.
- The `linkedinReconnect` search parameter names the sender to reconnect and is
  ignored unless it is a single UUID.
- The reconnect form submits the existing invitation command with the expected
  profile fixed to the account's own profile. It can only bring the same
  LinkedIn account back.
- Reconnect never replaces the Role's current sender. The form discloses when
  the Role has no sender, because a verified connection then creates the first
  association.
- The incident and task doors return no sender profile URL.

## Data

| Table                           | Purpose                                                                                       | Status                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `app.linkedin_sender_incidents` | One episode per definite disconnect, numbered per account, with owner and owner lock version. | **resolution_code** `verified_reconnected`; **opened_by** health, attempt, backfill |
| `app.operator_tasks`            | `linkedin_sender_incident_id` links one `linkedin_sender_disconnected` task per episode.      | open, completed, dismissed                                                          |

A partial unique index allows one unresolved episode per account and Company.
Another unique index allows one task per episode. A check ties the task type to
the incident link, a Company, no Role, an assignee and a fixed dedupe key.

## Gates and authority

| Gate or rule                                | What it guards                                     | Fail-closed behaviour                                         |
| ------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------- |
| `HEYREACH_API_KEY`, `HEYREACH_WORKSPACE_ID` | LinkedIn Tasks source, its count and task actions. | Tasks shows no LinkedIn source; actions return `not_enabled`. |
| Active auth-bound Member                    | Every web door.                                    | `actor_forbidden`.                                            |
| Task visibility                             | Task reads, count, dismiss and restore.            | `not_found`.                                                  |
| Owner lock compare-and-set                  | Claim and reassignment.                            | `state_conflict` with the current owner.                      |

The web role can execute seven doors: `load_linkedin_sender_tasks`,
`count_open_linkedin_sender_tasks`, `dismiss_linkedin_sender_task`,
`restore_linkedin_sender_task`, `load_company_linkedin_sender_incidents`,
`load_role_linkedin_sender_incident` and `change_linkedin_sender_incident_owner`.
The worker role can execute none of them. Neither role can read the incident
table directly.

## Invariants

- Only a definite `disconnected` status opens an episode.
- Only verified reconnection resolves an episode and completes its task.
- Task and owner changes grant no sending authority and touch no sender
  account, Role binding or hold.
- The status trigger has no exception handler. Its inserts are guarded by the
  unresolved-episode index.

## Testing

- `supabase/tests/324_linkedin_sender_incident_tasks.test.sql` covers the
  schema, privileges and door outcomes.
- `scripts/local/verify-linkedin-sender-incident-concurrency.ts` runs as
  `pnpm test:linkedin-sender-incident-concurrency-foundation` in the database
  and regression workflows.
- `apps/web/playwright.linkedin-tasks.config.ts` runs the browser suite with the
  HeyReach key and workspace set to fakes and the connection, Slack and Triage
  gates blank.
