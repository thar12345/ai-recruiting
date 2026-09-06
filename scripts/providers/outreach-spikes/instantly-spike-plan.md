# Instantly verification spike — plan

Status: written 2026-09-05, **not run**. Companion script: `instantly-spike.mjs` (same directory).
Answers the "Verify at Instantly before architecture" checklist in
`docs/plans/sending/requirements.md` §7 against a real Hyper Growth workspace, using only
mailboxes and a domain the operator owns. Provena's launch gates, suppression and warm-up
floor are irrelevant here: the script talks to Instantly V2 directly. Nothing in the repo is
modified; results feed §7, §4 D/E/G/H and `.claude/planning/decisions.md` S1–S4.

## Purpose

Every item in §7 is _documented but never observed_ (P4 never ran; R1 is unplaced). This spike
turns as many as possible into observed facts with request ids, so the Sending architecture
does not encode a guess about threading, webhooks, duplicates, or in-flight edits.

## Prerequisites

| Need                         | Detail                                                                                                                                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instantly workspace, API key | Hyper Growth (webhooks are gated to that tier and above). Create a scoped key for the spike, put it in `.env.local` as `INSTANTLY_API_KEY` (the name from `.env.example`), delete the key afterwards. The script reads it from env or `--env .env.local` and never prints it.         |
| One sender mailbox you own   | Connect an existing Google Workspace (or IMAP/SMTP) account in the Instantly UI. No DFY order and no warm-up are needed to observe mechanics; warm-up only matters for placement, which is not under test. The account appears in `accounts` and is the `--account` for the campaign. |
| One recipient inbox you own  | A Gmail (and, if available, an Outlook) address. Gmail's "Show original" exposes `In-Reply-To`/`References`. Plus-addressing (`you+nofirst@gmail.com`) gives a second lead for the empty-first-name case.                                                                             |
| One bounce address           | A non-existent local part on a domain whose MX you control (e.g. `nobody-<stamp>@your-domain`), so the hard bounce comes back to you and no stranger is mailed.                                                                                                                       |
| A public webhook capture URL | See options below. The URL is passed to `webhook-create --url`.                                                                                                                                                                                                                       |
| Node 24                      | Built-ins only; run with `node instantly-spike.mjs …` from this directory.                                                                                                                                                                                                            |

Capture options and what each leaks (payloads carry lead email, subject and possibly body):

- `npx smee-client --url https://smee.io/<channel> --target http://localhost:8787` plus the script's
  `receive` subcommand. Payloads transit smee.io in clear and are viewable by anyone with the
  channel URL; you cannot control the response code, so retry timing cannot be induced.
- A request-bin service (webhook.site, requestbin): same leak profile, stores payloads on a third
  party; also no response control.
- **Recommended:** the script's `receive` subcommand behind a tunnel you run (`cloudflared tunnel
--url http://localhost:8787` or `ngrok`). Payloads pass through the tunnel provider's edge but
  are stored only in your evidence file, already redacted; `--fail-first N` answers 500 to the
  first N deliveries so retry timing and disablement are observable.

## Safety and cost

- Nothing here costs money: no DFY order, no add-on. Campaigns and leads are free within the plan.
- Real mail is sent only when `activate` runs, only from your mailbox, only to addresses you added.
  The campaign has exactly one sender and its leads are your own two addresses plus one bounce
  address. Instantly's own bounce protection may pause the campaign after the bounce; that is an
  observation, not a failure.
- Every mutating subcommand prints what it will do and refuses without `--yes`; `--dry-run`
  prints the exact request without sending. Every artefact is named `provena-spike-<UTC stamp>`
  so `cleanup --prefix provena-spike- --yes` finds and deletes it.
- Time: with `--delay-unit hours` the whole matrix runs in one afternoon (~4 h operator time);
  with `days` (the default, needed for the weekend-deferral observation) it spans 3 calendar days
  at ~1 h/day. Setup (key, mailbox connect, tunnel) is ~45 min.

## Endpoints used

All paths come from `@instantlyai/sdk@1.0.0-beta.1`'s generated API classes (the same SDK the
repo's adapter wraps) and the bearer/header pattern from `scripts/providers/instantly-observe.ts`:
`GET/POST /api/v2/campaigns`, `GET/PATCH/DELETE /api/v2/campaigns/{id}`,
`POST /api/v2/campaigns/{id}/activate|pause`, `POST /api/v2/leads/add`, `POST /api/v2/leads/list`,
`POST /api/v2/leads/update-interest-status`, `DELETE /api/v2/leads/{id}`,
`GET/POST /api/v2/webhooks`, `GET /api/v2/webhooks/event-types`, `POST /api/v2/webhooks/{id}/test`,
`PATCH /api/v2/webhooks/{id}/resume`, `DELETE /api/v2/webhooks/{id}`, `GET /api/v2/webhook-events`,
`GET /api/v2/accounts`. Where `docs/INTEGRATION_API_READINESS.md` differs, the SDK wins and the
script prints the difference as an assumption: the readiness doc says bulk add "returns created
lead IDs and input indexes" — the SDK response is counts only (`leads_uploaded`,
`duplicated_leads`, `invalid_email_count`, …), so per-lead outcome is read back via `leads/list`;
the readiness doc lists "sequence-completed" — the SDK event type is `campaign_completed`.

## Test matrix

Legend: **calls** = script subcommands; **by hand** = what the operator does outside the script.

| §7 item                       | Calls                                                                                                                                                                             | By hand                                                                                                                                          | Evidence kept                                                                                                                                        | Pass                                                                                                                                                                                                                        | Observable here?                                                                                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1 status                     | `accounts` (field names only)                                                                                                                                                     | —                                                                                                                                                | warm-up field names on a connected account                                                                                                           | n/a                                                                                                                                                                                                                         | **No** — needs the paid DFY order and its warm-up series (R1)                                                                                                                                         |
| Threading                     | `create-campaign` (steps 2–3 empty subject), `add-lead`, `activate`, `lead-status`                                                                                                | Open all three mails in Gmail; "Show original"; copy `Message-ID`, `In-Reply-To`, `References`, `Subject` lines. Repeat in Outlook if available. | header names present/absent, thread count as seen (no header values with addresses)                                                                  | All three in one thread; steps 2–3 carry `In-Reply-To`/`References` pointing at step 1; subject shows as `Re:` without our writing it                                                                                       | Yes                                                                                                                                                                                                   |
| Webhook entitlement and shape | `webhook-create --url` (all_events or `--per-event`), `webhook-test`, `webhook-list`, `webhook-events`, `receive --fail-first 3 --marker "Bearer <token>"`, `webhook-resume`      | Reply to step 2 from the recipient inbox; watch `receive` output                                                                                 | header names, `authorization_matched`, `event_type`, payload key set, any `id`-like key, retry timestamps, `status`/`timestamp_error` on the webhook | 201 on create; our header delivered verbatim; payloads captured for `email_sent`, `reply_received`, `email_bounced`, `campaign_completed`; retry schedule visible in `webhook-events`; disabled → `resume` returns status 1 | Partly — `lead_unsubscribed` (no header, no footer under S4), spam complaint and `account_error` cannot be induced safely; `account_error` only if you deliberately revoke the mailbox's app password |
| Campaign and lead idempotency | `create-campaign --name X` twice, second with `--again`; `add-lead` twice with the same `--email`; second campaign + `add-lead` with the same email                               | —                                                                                                                                                | two ids for one name; `duplicated_leads` count; `leads_uploaded` on the cross-campaign add                                                           | Named duplicates are created (so Provena must store the id, never search by name); same email twice → `duplicated_leads: 1`; cross-campaign add either uploads (no workspace dedupe) or skips                               | Yes                                                                                                                                                                                                   |
| Leads into a running campaign | `activate`, then `add-lead-running --email you+late@…`, `lead-status` now and after the window                                                                                    | Confirm the mail arrives without you re-activating                                                                                               | campaign `status` stays 1; lead `status`, `status_summary`, `last_step_*`, `timestamp_last_contact`                                                  | Step 1 sent in the current window with no pause; per-lead schedule fields populated (or absent — recorded either way, drives C2)                                                                                            | Yes; if no per-step schedule is exposed, C2 must derive it from `last_step_timestamp_executed` + gaps                                                                                                 |
| Per-account scheduling        | `create-campaign` twice with the same `--account`; `--days weekdays --timezone America/Chicago`; `campaign-get`                                                                   | Check the `From:` of every received mail; if run on a Friday note when step 2 arrives                                                            | `email_list` readback, two campaign ids sharing one account, day/timing readback                                                                     | Only the one account sends; second campaign accepts the same account (else S1 topology must change); Saturday-due step arrives Monday                                                                                       | Mostly; weekend deferral only if the run straddles a weekend                                                                                                                                          |
| In-flight edit behaviour (E4) | after step 1 is delivered: `pause`, `update-copy --marker "[edited]"`, `resume`, `lead-status`; variant: `update-copy` without pausing                                            | Read the received step 2: does it carry the marker? Did step 2 arrive once?                                                                      | PATCH response, marker presence as observed (recorded as boolean), lead step timestamps                                                              | Marker present and exactly one step 2 → E4 "re-reads"; absent → E4 "pinned"; two step 2s → duplication, E5 must guard                                                                                                       | Yes                                                                                                                                                                                                   |
| Stop semantics                | `stop-lead` (interest `-1`) on lead A; `stop-lead --mode delete` on lead B; `lead-status` after each; reply to **step 2** from the recipient inbox for lead C, then `lead-status` | Send the reply from the recipient inbox                                                                                                          | 202 body, lead `status`/`lt_interest_status` readback, `email_replied_step`, no further mail arrives                                                 | No step 3 arrives for A, B or C; readback distinguishes the three; `stop_on_reply` fired on a follow-up reply                                                                                                               | Yes                                                                                                                                                                                                   |
| Bounce classification         | `bounce-lead --email nobody-<stamp>@your-domain`, `lead-status`, `webhook-events`                                                                                                 | Inspect the bounce in your mailbox                                                                                                               | `email_bounced` payload keys, lead `status` (`-1` expected), any hard/soft field name                                                                | Field naming recorded; H2 stays "every bounce is hard" unless a distinguishing field appears                                                                                                                                | Hard only; a soft bounce cannot be induced reliably                                                                                                                                                   |
| Merge fields                  | `add-lead --first-name Test`, `add-lead --email you+nofirst@…` (no first name); default token `{{firstName}}`, override with `--merge-token`                                      | Read both step 1 bodies                                                                                                                          | boolean: rendered name / rendered empty / literal token                                                                                              | Name renders; empty renders as nothing, not a literal (else D6's token check must also reject empty names)                                                                                                                  | Yes                                                                                                                                                                                                   |
| Campaign limit fields         | `create-campaign --no-limits`, `campaign-get`; compare with the default `50/50` campaign                                                                                          | —                                                                                                                                                | `daily_limit`, `daily_max_leads` readback on both                                                                                                    | Default values recorded → settles open decision 2 / S2                                                                                                                                                                      | Yes                                                                                                                                                                                                   |
| Rate limits in practice       | every call records `x-request-id`, `retry-after`, `*rate*`/`*limit*` headers                                                                                                      | —                                                                                                                                                | header names per call                                                                                                                                | Whether any 429 or `Retry-After` appears                                                                                                                                                                                    | Passive only; no burst is attempted                                                                                                                                                                   |
| Plan quotas                   | —                                                                                                                                                                                 | Read plan-details (repo probe already does) and the help-centre limits page; ask support for campaign-count limits                               | numbers, with source                                                                                                                                 | ≥ 90 campaigns allowed (3 mailboxes × 30 Roles)                                                                                                                                                                             | Not by API                                                                                                                                                                                            |

## Run order

Inside the send window you configured (default 08:00–16:00 America/Chicago Mon–Fri; pass
`--window 00:00-23:59 --days all` to send now). Replace `<c>` with the campaign id printed.

1. `accounts` — confirm your mailbox is connected; note warm-up field names.
2. `receive --fail-first 3 --marker "Bearer <token from step 3>"` in a second terminal; start the tunnel.
   (Start `receive` without `--marker`, run step 3, restart with the marker.)
3. `webhook-create --url https://<tunnel>/ --yes` — copy the token once; it is not shown again.
   `webhook-test --webhook <id> --yes`; `webhook-list`; `webhook-events`.
4. `create-campaign --account <you@sender> --recipient <you@gmail> --delay-unit hours --yes`.
   Then `create-campaign --name provena-spike-dup --yes` twice (second with `--again`).
   Then `create-campaign --no-limits --yes` and `campaign-get --campaign <c3>`.
5. `add-lead --campaign <c> --email <you@gmail> --first-name Test --yes` twice (observe `duplicated_leads`).
   `add-lead --campaign <c> --email <you+nofirst@gmail> --yes`. `add-lead --campaign <c2> --email <you@gmail> --yes`.
6. `bounce-lead --campaign <c> --email nobody-<stamp>@your-domain --yes`.
7. `activate --campaign <c> --yes`. Wait for step 1 (minutes). Read headers in Gmail. `lead-status`.
8. `add-lead-running --campaign <c> --email <you+late@gmail> --yes`; confirm it sends without a re-activate.
9. `pause --campaign <c> --yes`; `update-copy --campaign <c> --marker "[edited]" --yes`; `resume --campaign <c> --yes`.
10. When step 2 arrives: check the marker and thread headers; **reply to step 2** from `<you+late@gmail>`.
    `stop-lead --campaign <c> --email <you@gmail> --yes` (interest); `stop-lead --campaign <c> --email <you+nofirst@gmail> --mode delete --yes`.
11. After step 3 is due: `lead-status` for each address; `webhook-events`; `webhook-list` (was it disabled by the 500s? `webhook-resume`).
12. `cleanup --prefix provena-spike- --yes`; delete the scoped API key; stop the tunnel.

## Evidence and redaction

`instantly-spike-evidence.jsonl` beside the script (override with `--evidence`). Each line: time,
subcommand, request (method, path, redacted body), status, elapsed ms, rate/request-id headers,
redacted response. Redaction is automatic: any string with `@` keeps only its domain; `body`,
`subject`, `first_name`, `last_name`, `personalization`, webhook `headers` values, error messages
and URLs become length/host markers. Kept verbatim: ids, event type names, status integers,
timestamps, counts, field and header **names**. The webhook token is printed once to the terminal
and appears in evidence only as a SHA-256 prefix. Record the manual observations (thread headers,
marker presence, `From:`) as booleans in a short note; never paste raw headers containing addresses.
Hand the evidence file to the requirements owner; it can be committed under
`packages/integrations/test/fixtures/instantly/` only after the same synthetic-name/`example.invalid`
rewrite the fixture test enforces.

## Cleanup

`cleanup` pauses then deletes every `provena-spike-*` campaign and webhook. Assumption to verify in
the UI: deleting a campaign removes its leads (else delete them from the Leads view). Also delete
the scoped API key, revoke the tunnel, and — if you induced `account_error` — restore the mailbox
password. The connected mailbox can stay.

## What each outcome changes in the Sending requirements

| Observation                                               | Change                                                                                                                                                                |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Follow-ups not threaded, or subject required on steps 2–3 | D8 applies: D4 becomes subject-per-step, editor gains step 2–3 subjects, V1-OUT-32 amended (owner: campaign-sequences), S-decision D6 fallback                        |
| Payload carries no stable event id                        | G2 as drafted: dedupe by fingerprint (event type, provider timestamp, campaign, lead, email id, step); note that `webhook-events` ids exist only on the provider side |
| Payload carries an id                                     | G2 uses it as the primary dedupe identity; fingerprint stays as fallback                                                                                              |
| Event type names differ from the SDK enum                 | G6's closed set is keyed on observed names; the readiness doc's drift note is resolved with the observed spelling                                                     |
| Webhook create refused (entitlement)                      | G7 becomes polling-first (`ReplySyncPort`), `webhook_disabled` state becomes the default until entitled                                                               |
| Lead add to an active campaign pauses or is refused       | A4/B5 gain a pause → add → resume effect chain; C4 releases once per run per mailbox with the campaign paused for seconds                                             |
| Same email twice → duplicated (not deduped/rejected)      | `lead_duplicate` becomes Provena's own pre-check by enrollment, and the reconcile compares provider lead count to enrollments                                         |
| Workspace-wide dedupe across campaigns                    | Two Roles at one Company cannot both enrol a person (B9): enrollment on the second Role fails with `lead_duplicate`, surfaced, not retried                            |
| One account refused in two campaigns                      | S1 topology override: one campaign per Role with three senders; C5 per-mailbox accounting must then read `last_contacted_from`                                        |
| In-flight edit re-reads copy                              | E4 confirmed; E8's paused-card sentence added ("remaining steps use the edited copy")                                                                                 |
| In-flight edit pinned to old copy                         | E4 records "sent from the version live at enrolment"; E5 step-count changes need pause + re-add                                                                       |
| Changed delays reschedule twice / duplicate a step        | E5–E6 add a guard: never PATCH delays on a campaign with active leads; only bodies                                                                                    |
| Interest-status change does not stop step 3               | F3's stop effect uses `DELETE /leads/{id}` (or pause) instead; `stop_unconfirmed` threshold re-evaluated                                                              |
| `stop_on_reply` misses replies to follow-ups              | F2 relies on Provena's reply detection and issues an explicit stop for every reply; F3 becomes primary, not belt                                                      |
| Empty first name renders a literal token                  | D6 refuses leads without a usable first name at serialisation (already V1-OUT-76); Enrichment must never pass an empty string                                         |
| `daily_limit`/`daily_max_leads` default lower than 30     | S2/open decision 2 confirmed as "set explicitly"; the ceiling written is the observed default's safe upper value                                                      |
| Per-lead schedule not exposed                             | C2 derives projected follow-ups from `last_step_timestamp_executed` + serialised gaps + window; a note that the projection is Provena's estimate                      |
| Bounce payload distinguishes hard/soft                    | H2 soft-bounce branch activates with the observed field name                                                                                                          |
| `Retry-After` present on 429                              | L `provider_rate_limited` honours it instead of the fixed 60 s                                                                                                        |
