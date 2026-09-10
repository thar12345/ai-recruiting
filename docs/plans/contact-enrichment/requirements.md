# Contact enrichment — requirements

| Field                    | Value                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| Status                   | `Final — requirements signed off by the product owner 2026-09-06 (revision 3; probe A folded)` |
| Owner                    | Tharsihan (Engineer B)                                                                         |
| Target                   | V1 — PRD §3.4 "Publishing & sending", the enrichment half                                      |
| Amends                   | V1-OUT-17 and V1-OUT-18 as written in `docs/PRD.md`                                            |
| Adds                     | V1-OUT-55…69                                                                                   |
| Bakes in                 | `docs/plans/outreach/decisions.md` D1 (revised), D3, D4, D7, P7, P8, P12, E1–E15               |
| Reconciled with          | `docs/plans/publish/requirements.md` revision 3 (§5, V1-OUT-53, V1-OUT-54); review rounds 1–2  |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                                     |
| Last verified            | `2026-09-06`                                                                                   |

This document is the requirements input for the contact-enrichment slice. It is
not a delivery plan: it defines behaviour precisely enough that an architecture
and a delivery graph can be written from it without a further conversation. It
sits between two sibling projects — Publish upstream, Sending downstream — and
§5 states exactly what it takes from one and hands to the other.

The product rules remain signed off as above. Technical clarifications on
2026-09-06 make the existing retry, call-budget, safety, replay and figure rules
implementable. The owner subsequently accepted the [revision-4 architecture](./architecture.md)
as the delivery-planning baseline; provider proof remains a separate gate.

The provider-free vertical slice described here is implemented: Publish creates
durable enrichment work, the workflows runtime composes the strict Crust adapter
when its workflows-only key is present, and persisted progress is visible in the
product. Local and CI acceptance use injected synthetic responses. The dated
[Crust probe](../outreach/crust-probe-findings.md) preserves the disabled contact
entitlement observed on 2026-09-06 and records one operator-authorized successful
Phase B call on 2026-09-10. That call proved selected-account entitlement, one
successful response shape and retrospective billing/rate metadata. No hosted
credential is set by the repository; the durable pre-dispatch billing bound,
credential rotation, hosted activation, representative cohort and live product
acceptance remain explicit release gates in §7.

Vocabulary follows the shared table in the round-1 review: a row in
`campaign_memberships` is a **member**; a Crust `deliverable` address is
**verified**; an enrichment miss is **LinkedIn-only**; a post-bounce member has
**no deliverable email**; a mailbox that has passed warm-up is **ready**.

---

## 1. What this is, in plain English

**Contact enrichment buys a way to reach a person.** Sourcing gives us a
professional profile — name, title, career history, a LinkedIn URL — and none of
it is an address we can write to. When a CPL publishes a candidate into a
campaign, the OS asks Crust Data for that person's personal email and, in the
same answer, whether the mailbox is real and accepting mail. A person who comes
back with a verified personal address will receive the email sequence; a person
who does not is flagged LinkedIn-only and reaches HeyReach by export instead.
The CPL clicks Publish and, a few minutes later, reads the split. That is the
whole visible surface.

**It runs only at publish, never on the sourced batch.** A run pulls ~300
profiles and the CPL approves perhaps 30–50 of them. Every contact lookup is a
paid call — list price two credits per personal email found — so enriching the
whole batch pays for the half the CPL rejects. Enriching only what is published
makes the same budget go five to ten times further, and it keeps the purchase
behind a human decision: nobody is looked up because a scorer liked them, only
because a CPL chose them (V1-OUT-16). Publish requires a client-reviewed
sequence (D1, revised), so enrichment only ever runs after the copy has been
reviewed; it does not wait for a ready mailbox, so it ordinarily overlaps the
tail of warm-up and the split is known by the day Launch becomes possible.

**Personal, not work.** A work address is monitored by an employer, awkward to
receive a recruiting note on, and dead the day the person leaves. Personal
inboxes also do not send the out-of-office auto-replies that would otherwise
flood Triage (V1-TRI-2). Crust's coverage is known to skew toward business
addresses, which is why the personal-email hit rate is measured from the first
member and shown plainly; whether a second vendor is ever added is a decision a
person takes from that figure, not something the OS decides (V1-OUT-62). A
business address, if one is returned at all, is dropped at the adapter boundary
and never stored.

**"Verified" means Crust said `deliverable`.** Crust returns each address with a
status: `deliverable`, `catch_all`, `unknown` or `invalid`. `deliverable` is
documented as the exact mailbox confirmed to exist and accept mail. That is the
verdict Provena uses (D4); there is no second verification vendor in V1 and
none is added unless Crust returns no status at all. Everything that is not
`deliverable` is treated as not deliverable — a catch-all domain accepts
everything and tells us nothing, and "unknown" is a coin toss we do not take.
"Found but unverified" is a miss.

**Why a bounce is expensive.** A mailbox sends at most thirty emails a day (D5).
One hard bounce is more than three percent of that day's volume; mailbox
providers start throttling and junking a sender somewhere between two and five
percent. The domain that bounce lands on took four to five days to warm, is the
Role's only domain (V1-OUT-1), and carries the client's brand. A burnt domain is
retired and a new one warmed — days of lost capacity on a Role whose first
submission is measured in business days. Two credits to know an address is real
before the first send is the cheapest insurance the pipeline buys, which is why
an unverified address never enters a sequence, however plausible it looks.

---

## 2. The objects

| Object                  | Where it lives                                 | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Member**              | `app.campaign_memberships`                     | One published candidacy in one Role's campaign. Publish creates it as `pending_enrichment`; this slice moves it to `email_eligible` (with exactly one selected contact method) or `linkedin_only`, or leaves it pending with a named failure. This slice writes `blocked` in exactly two cases, both with a reason from Publish's closed list (V1-OUT-53): `suppressed` from its pre-call re-check, and `email_bounced` from the invalidation command Sending calls.                        |
| **Enrichment attempt**  | `app.enrichment_attempts`                      | The paid-call ledger: one row per provider call for one member — provider, attempt number, status, outcome (`verified_personal`, `work_only`, `unverified`, `not_found`, `invalid`, `error`), credits used, Crust request id, error code, idempotency key. It is keyed to a membership, so it cannot exist before Publish. It never holds an address.                                                                                                                                       |
| **Contact method**      | `app.contact_methods`                          | An email address that belongs to a **person**, not to a Role or Company: value, normalised value, classification (`personal`, `work`, `unknown`), verification status, when it was verified and by which connection, and — later — when it was invalidated and why. The only place an address is stored. One person may have several rows; only a `personal` + `verified` + not-invalidated row may ever be selected for sending.                                                           |
| **Verification status** | `app.contact_verification` on the row above    | `verified`, `risky`, `unverified`, `invalid`. Mapped from Crust's status: `deliverable → verified`, `catch_all → risky`, `unknown → unverified`, `invalid → invalid`. A hard bounce reported by Sending moves a row to `invalid` with reason `bounce` (D7, V1-OUT-69).                                                                                                                                                                                                                      |
| **Hit rate**            | Derived from attempts and memberships          | Displayed statistics, never acted on (E5). The **product figure** the CPL reads on a batch and a Role (members with a verified personal email ÷ members published) and the **vendor figures** on Settings (Crust `verified_personal` ÷ Crust terminal non-error attempts, over the locked first-100 cohort and over the rolling last 100), with raw counts and credits per verified email.                                                                                                  |
| **Provider connection** | `app.provider_connections`, `provider='crust'` | One global row, created by the first probe, carrying status (`pending`, `connected`, `degraded`, `disconnected`, `revoked`), last check and last error code. Every attempt and every contact method points at it. Without `CRUSTDATA_API_KEY` the row reads `disconnected` / `provider_not_configured` and nothing is called. The same key and one shared client module serve sourcing's search and profile-enrich calls (E11); the row is shared, entitlement per endpoint is not assumed. |

Two existing constraints shape everything above and are inherited, not chosen:
the baseline's `campaign_memberships_status_fields_check` requires
`selected_contact_method_id` exactly when the status is `email_eligible`,
requires it null for `linkedin_only`, and requires a `blocked_reason` for
`blocked`; and `enrichment_attempts` carries two unique keys —
`(membership, provider, attempt_number)` and `(provider_connection, idempotency_key)`.
One rule is this slice's own, not the baseline's: a `blocked` member's selection
is null (L2), which Publish's proposed column check enforces alongside its
closed `blocked_reason` list.

---

## 3. Requirements

### V1-OUT-17 (amended) — enrichment runs only at publish, through Crust, once per person

Contact enrichment runs only when a candidate is published — never on the
sourced batch, never on approval, never as a side effect of anything but the
Publish click. V1 enriches through Crust Data's contact-enrichment API, and the
OS shows the verified-personal-email hit rate from the first member.

**Amended:** results are stored on the **person** (`contact_methods`), referenced
from the membership, rather than "on the Candidate record" — an address is a fact
about a human, and a person published again must not be bought twice
(V1-OUT-55). Publish requires a client-reviewed sequence but not a ready mailbox
(D1, revised), so enrichment runs after copy review and usually during warm-up.
Suppression is checked by Publish before any paid call is queued (D3), and
re-checked by this slice before each call (V1-OUT-57). The hit rate is a
displayed figure only; nothing in the OS acts on it (E5).

_Fails as:_ any code path that enriches an unpublished person, or a published
one twice with a valid stored address, is a defect regardless of outcome.

### V1-OUT-18 (amended) — no verified personal email means LinkedIn-only

A published member with no verified personal email after enrichment — nothing
found, only a work address found, or a personal address found whose status is
anything but `deliverable` — is flagged LinkedIn-only and never enters the email
sequence.

**Amended:** a **provider failure is not a miss.** A member whose call failed
(no key, not entitled, credits exhausted, provider down, timed out, retries
exhausted) stays `pending_enrichment` in a named failure state (V1-OUT-58) and is
never counted as LinkedIn-only, because exporting them to HeyReach would spend a
LinkedIn touch on a person we could still have emailed for two credits. And a
**bounce is not LinkedIn-only either**: a member whose verified address later
hard-bounces becomes `blocked` / `email_bounced` — "no deliverable email" — and
is nobody's export by default (V1-OUT-69, Publish V1-OUT-54).

_Fails as:_ a `linkedin_only` member whose latest attempt outcome is `error`, or
one whose selected address was invalidated for bounce.

### V1-OUT-55 (new) — one paid call per person, and a verified address is reused

Before any call, the OS looks for an existing contact method for this person that
is `personal`, `verified`, not invalidated, and verified within **90 days** (E1;
Crust's stated verifier TTL replaces the 90 if they give one). If one exists the
member becomes `email_eligible` against it with no provider call and no attempt
row. Reuse crosses Roles and Companies (E2): the address is the person's, and
suppression is checked per Company regardless of where the address came from.
Two members for the same person cannot both buy: the second waits for the first
and then reuses.

_Fails as:_ two `enrichment_attempts` rows for one person whose first produced a
still-valid verified address.

### V1-OUT-56 (new) — only a personal, deliverable address qualifies

The only address that may be selected for a member is one Crust returned in its
**personal** array with status **`deliverable`**. Every personal address returned
is stored with its mapped status (E3); `catch_all`, `unknown` and `invalid` rows
are never selected. A business address is dropped at the adapter and never
persisted. A match Crust reports at less than full confidence, or more than one
match for one URL, is treated as no match (E4): a real address for the wrong
person, sent in a client's name, is worse than a miss.

_Fails as:_ `selected_contact_method_id` pointing at any row that is not
`personal` + `verified`, or at a row whose `invalidated_at` is set.

### V1-OUT-57 (new) — no paid call for a member that is no longer pending

The worker enriches a member only if it is still `pending_enrichment` at the
moment of the call, and only after re-reading the Company suppression list for
that person. A member that suppression has already moved to `blocked` is
skipped, unbilled. A member still pending whose identifiers match a suppression
— the case the resolution gap in §4·F leaves open — is written `blocked` with
reason `suppressed` from Publish's list, unbilled, and the re-check is recorded
as a `contact_safety_checks` row in the `publish` phase Publish adds (P7).
Publish's own check (D3) is the first line; this is the second, because the gap
between the two is minutes and a client's "please don't" can land in it.

_Fails as:_ an attempt row for a `blocked` member; a `blocked` member without a
reason.

### V1-OUT-58 (new) — a provider failure is a controlled, visible state

Every way the call can fail is a named code from a closed list, stored on the
attempt when a call was admitted, or on durable work when no call was made, and
shown on the batch: configuration missing, not entitled, credentials
rejected, credits exhausted, rate limited, provider unavailable, timed out,
malformed response, retries exhausted, identifier missing, could not check.
Retryable codes retry on the policy in §4·B. Account-level codes — credentials,
entitlement, credits — stop the batch after the first (E7): the remaining
members share one clear state, the batch offers one "Retry batch", and the
Settings card shows the same reason with the signed screen tone: degraded amber
or disconnected red. A per-member miss never stops the
batch. The member stays `pending_enrichment` throughout.

_Fails as:_ a member stuck pending with no code, or an error surfacing as
LinkedIn-only.

### V1-OUT-59 (new) — the request carries the LinkedIn URL and nothing else

The only identifier sent to Crust is the person's primary LinkedIn profile URL
from `person_identifiers`, sent as stored. No name, no company, no title, no
email, no internal identifier leaves Provena. The request asks for
`contact.personal_emails` only — omitting the projection would buy business
addresses and phone numbers the flow does not want and would pay for them. A
person with no LinkedIn URL on record is a terminal per-member failure
(`identifier_missing`), not a miss.

_Fails as:_ a request body containing any field beyond the URL and the personal-
email projection.

### V1-OUT-60 (new) — the address lives in one place, and travels nowhere

An email address is stored in `contact_methods` and nowhere else: not on the
attempt, not in an outbox event, not in an Inngest step result, not in a log
line, not in an audit row, not in an error message. Events carry IDs and a
correlation id. Logs carry attempt id, membership id, provider code, HTTP class,
latency, credits used, Crust request id and rate-limit headroom. Audits record
outcome codes and statuses. Raw provider payloads are not retained (E8).

_Fails as:_ `findUnsafeEventValues` flagging an enrichment event; any log or
audit fixture containing an `@`.

### V1-OUT-61 (new) — the hit rate is shown from member one, and never acted on

The OS reports the **product figure** per batch and per Role — members with a
verified personal email ÷ members published — on the Members card, and the
**vendor figures** on Settings — Crust `verified_personal` ÷ Crust terminal
non-error attempts, once over a cohort locked at the first 100 such attempts and
once over the rolling last 100 — with the raw counts behind each and the credits
spent per verified email. Errors and reuses are in neither numerator nor
denominator of the vendor figures and are reported beside them. A hard bounce
counts as a verification failure in the vendor figures (P12) and removes the
member from the product figure's numerator.

No threshold is stored, no banner appears, nothing switches (E5). The figures
exist so a person can decide; the OS decides nothing from them.

_Fails as:_ any stored percentage, any comparison against a threshold, any copy
naming a vendor the OS might add.

### V1-OUT-62 (new) — Clay is not built, and nothing in V1 decides for it

No adapter, routine, credential, connection row, switch or copy for Clay exists
in V1. The only thing this slice does for a possible second vendor is not
preclude one: `ContactEnrichmentPort` is provider-agnostic and
`enrichment_attempts.provider` is a column, so an adapter could sit behind the
same port later. Whether one ever does is Tharsihan's decision, taken from the
figures in V1-OUT-61 and outside the OS.

_Fails as:_ any code path that names Clay beyond the existing enum value.

### V1-OUT-63 (new) — entitlement is proven by one approved, bounded probe

Before the slice's closing steps, Tharsihan runs, by hand, once, the script
described in §4·H: key from the environment and never printed, the two free
account-discovery calls, then at most one `POST /person/contact/enrich` for one
operator-chosen public URL, on an explicit "go" acknowledging up to two credits
(E11). The result is recorded as a sanitised fixture and as an **Observed**
entry in `docs/INTEGRATION_API_READINESS.md`. The probe is never automated and
never uses a candidate's URL.

_Why:_ Contact Enrich is documented as Enterprise-or-higher with self-serve keys
receiving 403. The slice is built from the documented contract and tested with
injected fake responses, as the Instantly and OpenAI adapters are; the probe is
what turns Documented into Observed before the first live run, and any
difference it finds is confined to the adapter's mapping layer.

### V1-OUT-64 (new) — the CPL never enters or corrects an address

There is no field anywhere in this slice where a Member types an email address.
A typed address has no verification, and an unverified address is exactly the
thing that bounces. The Candidates drawer and the Members card show the
enrichment status read-only. "Use my other email" (V1-TRI-13) belongs to Triage
and to Sending's provider path; when it lands, an address a candidate stated
arrives as an `unverified` contact method through a command this slice owns,
and is selected only once verified.

_Fails as:_ any form field accepting an email for a person.

### V1-OUT-65 (new) — a true miss is not retried

A member flagged LinkedIn-only after a terminal Crust outcome (`not_found`,
`work_only`, `unverified`, `invalid`, `identity_uncertain`) is not re-enriched —
same vendor, same URL, same answer, two credits for nothing. The only re-runs are
of **failures** (V1-OUT-58), and they are requested, never automatic, including
after a Role is un-archived.

_Fails as:_ a second Crust attempt whose predecessor was a terminal non-error
outcome.

### V1-OUT-66 (new) — a `crust` connection row, failing closed

A single global `provider_connections` row for `crust` is created by the first
probe and carries status, last check and last error code. The key is
`CRUSTDATA_API_KEY` (E12). Without it the row reads `disconnected` /
`provider_not_configured`, work fails closed with that code before any network
call or paid-attempt row, and the Settings card reads Disconnected with the
reason. "Not configured" is the no-row state. The card shows
status, last check, credits remaining when the provider reports them, and the
vendor figures of V1-OUT-61. An account-level failure during a batch immediately displays the same reason
(E13), using the signed degraded-amber/disconnected-red screen states.

_Fails as:_ a call attempted with no key; a card claiming a connection no probe
has made.

### V1-OUT-67 (new) — bounded time, bounded retries, under the provider's rate

Each call has a 30-second deadline. `429` waits for the provider's reset plus
jitter; `5xx` and network failure retry on a bounded exponential schedule to a
maximum of five attempts per member within 24 hours, then `retries_exhausted`.
Calls are paced at **ten per minute** for enrichment (E10) under the documented
15 requests per minute, treated as account-shared with sourcing. An answer that
is lost — timeout after sending, dropped connection — is `ambiguous` and
re-attempted once automatically; a second ambiguity is the visible "couldn't
check — retry" state (E6). A duplicate two-credit lookup is accepted where a
duplicate domain order would not be.

_Fails as:_ an unbounded retry loop; a batch of forty completing faster than ten
calls a minute permits.

### V1-OUT-68 (new) — the CPL sees the split, the pending, and the failed

While a batch enriches, the Members card shows Publish's per-batch summary —
verified email, LinkedIn-only, still finding, blocked — with this slice's failed
count beside it, and one row per member. A pending member past **fifteen
minutes** (one stored policy value, P8/E15, read by both slices) reads "taking
longer than usual" in Publish's copy. A failed member names its code in plain
words; a batch with failures offers one retry. A member row never shows the
address to anyone but an active Member on the Role's own page, and never in a
list view.

_Fails as:_ a batch with a failed member and no visible reason or action; two
thresholds for one row.

### V1-OUT-69 (new) — a bounce invalidates the address; Enrichment owns the command

When Sending observes a hard bounce for a member it calls one command this slice
owns — **invalidate contact method for bounce**. The command marks the address
row `invalid` with reason `bounce`, clears the member's selection, and writes
the member `blocked` with reason `email_bounced` (E14, P12). The Members card
reads that pair as "Email bounced — no deliverable address". The person is not
suppressed; the address is (D7). The command performs the membership write
itself so that Sending never touches `contact_methods` or membership status on a
bounce, and one row has one writer. §4·L states exactly what it writes and
refuses.

_Fails as:_ a bounce writing a `company_suppressions` row; a bounced address
remaining selectable; a `blocked` / `email_bounced` member with a non-null
selection.

---

## 4. Behaviour, without gaps

Each rule is stated so it becomes a test without a further conversation.

### A · Trigger and ordering

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | The initial trigger is Publish's one IDs-only outbox event per publication batch, `provena/publication.enrich.requested.v1`, on the generic lane. Enrichment registers durable generation-bound work from that committed intent; an explicit failure Retry re-emits the same event with its own idempotency key, never creates another initial trigger.                      |
| A2  | The envelope is Publish's: the standard fields (`companyId`, `roleId`, `candidacyId: null`) with `recordId` = the batch id. The worker reloads the campaign and the batch's `pending_enrichment` members from PostgreSQL by that id. Nothing else travels in the event.                                                                                                      |
| A3  | Members are processed in publish order, one at a time per Role, each committed on its own so partial progress is visible and a crash resumes at the next member, not the first.                                                                                                                                                                                              |
| A4  | A member is claimed for a call only if still `pending_enrichment`. `blocked` is skipped and left as suppression wrote it; any other status is a no-op.                                                                                                                                                                                                                       |
| A5  | Before every fresh network dispatch, including resumed work and retries, re-read Company suppression for this person under the shared Company/Person lock contract. A still-pending match becomes `blocked` / `suppressed`, unbilled, with one `publish` safety check; a pass is recorded as allowed. Read-only effect reconciliation may run without buying another lookup. |
| A6  | Before each call the reuse check (E3) runs. A hit completes the member with no provider call.                                                                                                                                                                                                                                                                                |
| A7  | A second Publish on the same Role while a batch is enriching queues behind it; the same member cannot be in two batches (`unique (campaign_id, candidacy_id)`).                                                                                                                                                                                                              |
| A8  | An archived Role or inactive Company stops the batch: remaining members stay pending with `role_inactive`, nothing is billed. Un-archiving does not resume it; a Member requests "Retry batch".                                                                                                                                                                              |

### B · The Crust call

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Endpoint: synchronous `POST /person/contact/enrich`, one URL per call, projection `contact.personal_emails` only, header `x-api-version: 2025-11-01`. The documented request field is `professional_network_profile_urls: [url]`; strict request/response schemas are specified in architecture §3.3. No batch endpoint.                                                                                                                                                                                                                                                                                 |
| B2  | Input: the person's primary `linkedin_url` identifier, sent **as stored** until the URL-form check in §7 answers which forms Crust canonicalises. Nothing else is sent (V1-OUT-59).                                                                                                                                                                                                                                                                                                                                                                                                                      |
| B3  | Deadline 30 seconds per call. Expiry before the request is sent is `provider_timeout` (retryable); a lost answer after sending is `ambiguous` (B8).                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| B4  | Closed provider/work codes, enforced by the relevant table and command: `provider_not_configured`, `provider_not_entitled`, `provider_authentication_failed`, `provider_credits_exhausted`, `provider_rate_limited`, `provider_unavailable`, `provider_timeout`, `provider_response_malformed`, `provider_invalid_request`, `identifier_missing`, `identity_uncertain`, `ambiguous`, `retries_exhausted`, `role_inactive`. A proven exhausted child handoff adds work-only `dispatch_failed`; it is not a provider error or paid attempt. Identity uncertainty is the successful miss evidence of C4/C5. |
| B5  | HTTP mapping: `400 → provider_invalid_request`; `401 → provider_authentication_failed`, `402 → provider_credits_exhausted`, `403 → provider_not_entitled` (account halt); `404` or a validated empty result → `not_found`. `429` retries after reset plus jitter; reset is a duration in seconds. Explicit 5xx or known pre-dispatch transport failure retries as `provider_unavailable`; a lost answer after dispatch follows B8. See architecture §3.3 for the documented error-type discrepancy and fail-closed mapping.                                                                              |
| B6  | Five admitted possible calls per member in a rolling 24 hours, across retries and work generations; exponential backoff plus jitter. Each admitted retry gets a new attempt number and terminal attempts never reopen. Exhaustion records `retries_exhausted` and next eligible time on work without inserting a sixth no-call attempt or extending the budget window. A crash after admission counts conservatively when billing is unknowable.                                                                                                                                                         |
| B7  | At most one actual call in flight per Role and never more than ten actual starts in a minute deployment-wide. Every initial/retry/replacement call requires the durable policy-backed DB permit in architecture §3.1; workflow-start throttling alone cannot enforce this. Provider reset/effective account limits may tighten the ceiling. No slot accumulated while waiting can authorize a burst.                                                                                                                                                                                                     |
| B8  | Ambiguous (E6): record the admitted attempt as ambiguous; allow one automatic replacement for that durable work generation. A second ambiguity stops visibly as Couldn't check — retry. Delayed/duplicate events and stale callbacks cannot reset this allowance. Explicit Member Retry creates a generation but retains the rolling five-call budget. Possible duplicate credits remain visible.                                                                                                                                                                                                        |
| B9  | An account-level stop is one durable batch state; remaining members stay pending with its reason and one Retry batch action. Settings shows the corresponding degraded/disconnected state from the signed screens; missing configuration stays disconnected. Successful probes may restore health but do not clear the halt or resume work without explicit Retry.                                                                                                                                                                                                                                       |
| B10 | Each call is claimed as a provider effect keyed on `(membership id, attempt number)` before the request and completed or failed after; a claim already completed is never re-called.                                                                                                                                                                                                                                                                                                                                                                                                                     |

**Recovery clarification (2026-09-06).** Recovery starts from the committed batch
and canonical outbox even when the parent worker never registered any member
work. Intentional parent/child re-drives use a persisted delivery ordinal, while
ordinary transport retries reuse it; neither creates another initial business
intent. Batch Retry advances generation only after unaffected work and admitted
calls have settled. Account/lifecycle halts hold unstarted siblings; ordinary
unhalted siblings finish first. The retry subset is pinned to failed/held pending
members. Terminalized ambiguous attempts retain cost evidence and budgets without
permanently disabling explicit Retry. The facet names in-progress/recovering
instead of offering a Retry that could invalidate another member's work.

### C · Verification semantics

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | The verdict is Crust's per-address `status`. `deliverable` is verified. `catch_all`, `unknown`, `invalid` and any unrecognised string are not. An unrecognised string maps to `unverified` and is tallied, never thrown.                                                                                                                                                                                                                                                  |
| C2  | Only addresses in the **personal** array are considered. Anything in a business array — present despite the projection or not — is dropped at the adapter boundary, never persisted, and yields outcome `work_only` if it was the only thing returned.                                                                                                                                                                                                                    |
| C3  | Several personal addresses: store valid personal observations under the shared-row protection rules in architecture §3.2; select the first current-response `deliverable` whose same-person stored row is verified and noninvalidated. Preserving an older selected verified row against a risky/unknown/invalid observation cannot turn that observation into a hit. Bounced rows remain invalid; freshness-based reuse is the separate E3 path.                         |
| C4  | Identity (E4): exactly one match at full confidence is required. Zero matches → `not_found`. More than one, or confidence below full, → `identity_uncertain`, treated as a miss (LinkedIn-only) and recorded so its frequency is visible before anyone relaxes it.                                                                                                                                                                                                        |
| C5  | A qualifying deliverable personal observation yields `verified_personal` + `email_eligible`; personal with no selectable deliverable yields `unverified` (or `invalid` when every address is invalid) + `linkedin_only`; business only yields `work_only`; nothing yields `not_found`. Identity uncertainty is `not_found` + `linkedin_only`, recorded as identity evidence and excluded from vendor figures; provider failures are `error` and leave membership pending. |
| C6  | Verification has an age: `verified_at` is the call's completion time, and reuse (E3) respects the 90-day window. Nothing re-verifies a stored address on a schedule; a stale one is re-bought when next needed.                                                                                                                                                                                                                                                           |
| C7  | No second verifier. If Crust returns addresses without any status field — not expected, since the account's schema lists one (§7) — that is a **stop-the-live-run** finding: every address maps to `unverified`, nobody becomes email-eligible, and D4's "second vendor only if Crust returns none" is triggered as a decision, not a fallback.                                                                                                                           |

### D · Outcomes per member

Row copy for every status is Publish's (Publish rev 3 §4·D); this slice supplies
the facet the copy renders — status, latest attempt code, elapsed time.

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | `email_eligible`: `selected_contact_method_id` set to one `personal` + `verified` + not-invalidated row; `enrichment_completed_at` set.                                                                                                                                                                                                                                                                                                                                |
| D2  | `linkedin_only`: `linkedin_only_at` and `enrichment_completed_at` set; the attempt outcome and code say why — no email found, only a work email, found but failed verification, could not confirm the same person — and the facet exposes that reason for the drawer.                                                                                                                                                                                                  |
| D3  | `blocked` / `suppressed`: written by `apply_company_suppression` once Publish's migration fixes its missing reason (V1-OUT-53), or by this slice's pre-call re-check (A5). Enrichment skips a member already blocked.                                                                                                                                                                                                                                                  |
| D4  | Failure keeps status `pending_enrichment`; its named reason comes from an admitted attempt, a batch halt, or durable no-call work failure. Publish renders Enrichment failed · {reason}. Account failures share one batch reason. Lost child handoff must reach bounded recovery then factual dispatch failure, rather than remain silently pending.                                                                                                                   |
| D5  | The batch summary counts Publish's four — verified email, LinkedIn-only, still finding, blocked — plus this slice's failed count. A batch with failures offers one "Retry batch"; a batch with none pending and none failed is done.                                                                                                                                                                                                                                   |
| D6  | Retry re-queues exactly failed/held still-pending work in that batch. A new paid attempt is created only if a later call is admitted. Successes, true misses and blocked members stay untouched. Any active Member may retry; actor, expected generation and idempotency are checked. Replays resolve before clearing a current halt; stale retries cannot clear a newer halt. No automatic resume follows an account stop or un-archive; rolling budgets still apply. |
| D7  | The Launch card's published-members gate counts `email_eligible` members only (Publish V1-OUT-49). A batch of forty that all came back LinkedIn-only leaves Launch blocked with the reason named.                                                                                                                                                                                                                                                                      |
| D8  | The "taking longer than usual" threshold is one stored policy value, fifteen minutes (P8/E15), owned with this slice's policy rows and read by Publish for the row and the batch summary. It is a signal, not a failure: no code, no retry.                                                                                                                                                                                                                            |

### E · The paid-call ledger

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | One attempt per admitted possible provider call, inserted before dispatch and settled after; idempotency derives from membership/attempt number and the connection key stays unique. Definite no-call reuse, suppression, missing identifier, budget wait/exhaustion, lifecycle hold and dispatch failure are durable work results, not fabricated paid-attempt rows. An admitted call whose response is lost remains conservatively counted. |
| E2  | Evidence for every admitted attempt, including failure or malformed response: outcome/status, finite nonnegative credits from `X-Credits-Used` whenever present, and a validated safe Crust request id. Missing credits are unknown, not zero. Monetary cost is filled only using a stored effective credit price/currency pair; credits are never currency.                                                                                  |
| E3  | Reuse selects a personal + verified + noninvalidated contact verified within 90 days, under the shared Person/contact lock, without call or attempt. A stale row is re-bought; only a new deliverable observation refreshes its `verified_at`. A preserved old row after a miss does not acquire fresh verification. The unique person/normalized address prevents duplicate contact rows.                                                    |
| E4  | Reuse crosses Roles and Companies (E2). Reversed only if Crust's licence scopes lookups per client.                                                                                                                                                                                                                                                                                                                                           |
| E5  | Two memberships for one person enriching at once: the second takes a per-person claim, finds it held, waits, then runs the reuse check. Never two calls for one person within one minute.                                                                                                                                                                                                                                                     |
| E6  | The ledger is append-only. A retry is a new row; a bounce (V1-OUT-69) touches the contact method and the membership, not the attempt.                                                                                                                                                                                                                                                                                                         |
| E7  | Attempt rows never hold an address, a URL or a name. `raw_payload_ref` stays null: raw payloads are not retained (E8).                                                                                                                                                                                                                                                                                                                        |

### F · PII rules

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Store addresses and normal forms only on contact methods. Other fields contain ids, controlled statuses/codes, numeric costs and bounded safe request tokens; unknown unsafe provider strings are dropped/tallied, never retained as raw metadata. Business addresses and raw payloads are never stored.                                                                                                                                              |
| F2  | Events: ids and correlation only, validated by the registry's PII scan on every publish and consume.                                                                                                                                                                                                                                                                                                                                                  |
| F3  | Logs and traces: attempt id, membership id, Role and Company ids, provider and operation, HTTP class, normalised code, attempt number, latency, credits used, Crust request id, rate remaining/reset. Never the address, URL, name, auth header or raw payload.                                                                                                                                                                                       |
| F4  | Audits record completion/failure/retry/invalidation with ids, controlled outcome/code, actor and an attempt number only when this operation admitted a call. Reuse has no new attempt and exposes no other Company's attempt id. Exact bounce-application replay appends no duplicate audit. No address enters before/after JSON.                                                                                                                     |
| F5  | Email normalisation: one email normaliser in `packages/domain`, shared with suppression, produces `contact_methods.normalized_value`, so a suppressed `a@y` matches a stored `a+x@y` at send time.                                                                                                                                                                                                                                                    |
| F6  | LinkedIn URL: the stored `person_identifiers` row is written by sourcing (Owner A), and its normal form is a requirement on whoever writes it, not on Publish or this slice. Until that lands, this slice — like Publish — normalises on read with the suppression normaliser for matching, and sends Crust the raw stored value (B2). The seed today stores full URLs a suppression join would miss; the re-check in A5 exists for exactly that gap. |
| F7  | The Members card shows an address only on the Role's own Outreach page, to an active Member, one row at a time. List views, the Companies home and Settings never show one.                                                                                                                                                                                                                                                                           |

### G · The hit-rate figures

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | Product figure, full batch/Role: eligible/enrolled/completed having been eligible ÷ published members, excluding blocked/suppressed. Count only a still-valid selected or historically recorded personal verified contact; include reuse. A completed member's late bounce removes its numerator contribution even though completed status remains untouched. Publish renders the summary, not a sum of its current page. |
| G2  | **Vendor figures** (global): Crust attempts with outcome `verified_personal` ÷ Crust attempts whose outcome is terminal and not `error`, computed twice — over the cohort locked at the first 100 qualifying attempts, and over the rolling last 100. A `verified_personal` attempt whose address later hard-bounces counts as a verification failure (P12).                                                              |
| G3  | Show raw vendor numerator/denominator and separate errors, ambiguous, uncertain and reuse counts. Credits per verified email is recorded Crust credits ÷ immutable `verified_personal` attempt count; its denominator is not the bounce-adjusted vendor numerator. Show missing-credit count beside the known sum, with no complete-total claim; zero denominator is not yet. Cohort progress is n of 100 until locked.   |
| G4  | Shown only on the Settings page beside the Crust Data connection card (G2, G3) and, for G1, on the Role's Members card. Neither is a chart; each is a number with its denominator.                                                                                                                                                                                                                                        |
| G5  | Nothing reads these figures but a person. No stored threshold, no comparison, no banner, no vendor recommendation, no switch (E5).                                                                                                                                                                                                                                                                                        |
| G6  | Both figures are derived from ledger and membership rows at read time; nothing stores a percentage.                                                                                                                                                                                                                                                                                                                       |

### H · The entitlement probe

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | Run once, by hand, by Tharsihan, on an explicit "go" acknowledging that up to two credits may be spent (E11). Never scheduled, never in CI, never from the web app.                                                                                                                                                                                                 |
| H2  | Free discovery: GET account/endpoints and account/credits. Check endpoint `status = enabled` and the required personal-email/status field grants, not a boolean named enabled. Dated successful discovery proves those entitlements for the key; Phase B remains the optional bounded response/billing observation.                                                 |
| H3  | Step two, if needed: one `POST /person/contact/enrich` for one public LinkedIn URL chosen by the operator as synthetic-safe — never a candidate's — with the personal-email projection. At most two credits.                                                                                                                                                        |
| H4  | Recorded: sanitised fixtures (shape, statuses, header names with values redacted, addresses replaced) under the integrations test fixtures; an **Observed** paragraph in the readiness dossier; the key never printed, pasted or committed.                                                                                                                         |
| H5  | A `403` on step two, or discovery without the endpoint, does not stop the build: it holds the closing steps — Phase B, one live end-to-end run, tightening the mapping — until Crust enables the endpoint. Meanwhile the adapter fails closed as `provider_not_entitled`, Publish still records intent and the LinkedIn-only path carries the pilot (decisions.md). |

**The probe.** A script Tharsihan reads and approves before running, behaving
exactly as follows and no more:

1. Reads `CRUSTDATA_API_KEY` from the environment. If absent, prints
   "not configured" and exits without a request. Never prints, logs or echoes the
   key or any header value.
2. Sends `GET /account/endpoints`, then `GET /account/credits`, each with the
   version header, each under a 30-second deadline. Prints, for each: the HTTP
   status, the response's top-level field names, whether `/person/contact/enrich`
   appears as enabled, the credits-remaining figure if present, and the names of
   any `x-ratelimit-*` headers present.
3. Stops there unless invoked with an explicit flag naming one public LinkedIn
   URL the operator chose. With that flag, sends at most **one**
   `POST /person/contact/enrich` for that URL with `fields: ["contact.personal_emails"]`.
4. Prints for that response: the HTTP status; the top-level and nested field
   names of the envelope (`matched_on`, `match_type`, `matches`,
   `confidence_score`, `person_data.contact.*` — whatever is actually present);
   the count of personal addresses returned; the **set of `status` strings
   present** (or "no status field"); whether a business array was present despite
   the projection; whether `X-Credits-Used` was present and its value; whether a
   request-id header was present and its name. It prints **no address, no name,
   no URL from the response, and no raw body**.
5. Writes the same redacted shape to a fixture file under the integrations test
   fixtures with the address values replaced by reserved example addresses. Exits.

### I · Manual paths

| Id  | Rule                                                                                                                                                                                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | No Member enters, edits or deletes an email address in this slice (V1-OUT-64).                                                                                                                                        |
| I2  | The only Member actions are **Retry batch** (D6) and reading status. Both are active-Member-gated and audited.                                                                                                        |
| I3  | The Candidates drawer's contact section reads the same facet as the Members row — verified, LinkedIn-only with reason, blocked with reason, failed with reason, pending — and offers no edit.                         |
| I4  | A "use my other email" reply (V1-TRI-13) will arrive through Triage as a command this slice owns — add an `unverified` personal contact method from a stated source — and is not built here. It never selects itself. |

### J · Re-enrichment

| Id  | Rule                                                                                                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| J1  | A terminal miss is final (V1-OUT-65). No button, no schedule, no "try again" for `linkedin_only`.                                                                                                                                                        |
| J2  | Failures retry on B6 policy and D6 explicit request. Each admitted retry call becomes a new paid-ledger row; no-call waiting/refusal does not. A no-call recovery failure can expose the existing Retry action through durable factual eligibility.      |
| J3  | A member published again for the same Role is impossible; the same person on another Role reuses (E3) or, past the window, is re-bought — that is a fresh publish, not a re-enrichment.                                                                  |
| J4  | A bounced member (`blocked` / `email_bounced`) is not re-enriched: the person's other stored personal addresses, if any, are not auto-selected, and no call is made. The CPL's only path is the manual export from the Outreach row (Publish V1-OUT-54). |

### K · The provider connection

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | One global crust connection, created by the first probe as connected, degraded or disconnected with a controlled code. A revoked row is never overwritten by a probe.                                                                                                                                                                                                                       |
| K2  | Without CRUSTDATA_API_KEY the composition root creates no adapter; work halts as provider_not_configured without network or a paid attempt, and the probe writes disconnected/provider_not_configured.                                                                                                                                                                                      |
| K3  | `CRUSTDATA_API_KEY` is a static boot secret in the environment store, following `INSTANTLY_API_KEY` — not Vault, which ADR 0003 reserves for dynamic per-connection credentials. It already exists in the operator's `.env.local`; this slice adds it to `.env.example` and the config schema (E12).                                                                                        |
| K4  | Free account discovery runs every fifteen minutes in a separate bounded never-throwing reconciliation step; disabled endpoint/required fields records provider_not_entitled. Each controlled outcome has the routing in architecture §3.5; failures cannot fall through to paid calls. If billing appears, stop this cadence until a reviewed daily gate exists. The probe enriches nobody. |
| K5  | Settings shows a Crust Data card beside Instantly: status, last check, error in plain words, credits remaining when reported, and beside it the vendor figures and counts of G2/G3. "Not configured" when no row.                                                                                                                                                                           |
| K6  | An account failure promptly updates the connection with the signed degraded/disconnected tone and named reason. A later successful probe/call can clear health, but cannot clear a batch halt or restart work. Halting cannot overwrite missing-key disconnected as degraded.                                                                                                               |

### L · The invalidation command Sending calls

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | Inputs: the contact method id, the membership id the bounce was observed on, the observation time, a reference to Sending's delivery event, a correlation id. No address travels in; the row is addressed by id.                                                                                                                                                                                                                                                                        |
| L2  | Writes, in one transaction: the contact method → `verification_status = 'invalid'`, `invalidated_at` = observation time, `invalid_reason = 'bounce'`; the named membership → `selected_contact_method_id = null`, `status = 'blocked'`, `blocked_reason = 'email_bounced'`; one audit row.                                                                                                                                                                                              |
| L3  | Also, in the same transaction, every **other** membership across Roles and Companies that is `email_eligible` and selects the same row → the same pair. An `enrolled` member elsewhere is left to its own bounce; Sending owns that enrollment.                                                                                                                                                                                                                                         |
| L4  | Named eligible/enrolled membership is blocked only while it still selects this exact contact. Completed returns already_terminal: contact invalidates, membership stays completed, no operator task. Replay is scoped to delivery event + membership + contact: exact replay returns its stored result without duplicate audit. Another enrolled membership's later bounce must still apply even when the shared contact was already invalidated; preserve the first invalidation time. |
| L5  | Refuses, as named outcomes: `not_found` (no such row or membership); `selection_mismatch` (the membership does not select that row — the address is still invalidated, the membership untouched, the mismatch audited); `status_conflict` (membership `pending_enrichment`, `linkedin_only` or `blocked` — the address is still invalidated, the membership untouched, the conflict audited).                                                                                           |
| L6  | Never writes `company_suppressions`, never touches another contact method of the person, never writes `linkedin_only`. Worker-callable with actor `provider`; no Member actor exists on this path.                                                                                                                                                                                                                                                                                      |

---

## 5. Contract with sibling projects

**Consumed from Publish (Publish rev 3 §5).** One IDs-only outbox event per
publication batch, `provena/publication.enrich.requested.v1`, on the generic
lane, with `companyId`, `roleId`, `candidacyId: null` and `recordId` = the batch
id; `campaign_memberships` rows in `pending_enrichment` bound to a candidacy, a
person and the client-reviewed campaign version; the guarantee that every member
passed the publish-time suppression check recorded in `contact_safety_checks`
(D3, P7) and that Publish spent nothing; and Publish's promise that after
writing `pending_enrichment` it never touches `status`,
`selected_contact_method_id`, `enrichment_completed_at`, `linkedin_only_at` or
`blocked_reason` again. The person's LinkedIn URL is in `person_identifiers` as
sourcing stored it; Publish does not write or normalise it, and neither slice
requires the other to (F6).

**Handed to Publish.** The four status outcomes on the membership row; a read of
the current generation's attempt, work or batch failure reason and factual retry
eligibility per member (Publish D3); the product figure
(G1) for Publish D15; the fifteen-minute "taking longer" policy value (P8/E15);
the "Retry batch" action. Row copy is Publish's; this slice supplies the facet.

**Handed to Sending.** Members in `email_eligible`, each with exactly one
`selected_contact_method_id` pointing at a `personal` + `verified` +
not-invalidated row — the only address Sending may use for that member. Sending
does not choose among a person's rows, does not read `risky` or `unverified`
ones, and re-runs the Company suppression check itself at send (V1-SRC-20):
enrichment's check was a cost control, not Sending's safety. The Launch card
counts `email_eligible` members only for its published-members gate.

**Called by Sending.** The invalidation command in §4·L. Sending never writes
`contact_methods` or membership status on a bounce; it calls the command with
ids, and the command ends the member `blocked` / `email_bounced` with the
selection cleared (E14, P12, Publish V1-OUT-54). Soft bounces change nothing and
never reach the command.

**Requested of sourcing (Owner A).** A stated normal form for
`person_identifiers.normalized_value` where `kind = 'linkedin_url'`, ideally the
suppression normaliser's (`linkedin.com/in/<slug>`), so suppression's exact join
resolves a person. Until then both Publish and this slice normalise on read.

**Requested of Suppression.** `apply_company_suppression` writes
`blocked_reason = 'suppressed'` when it blocks a member — Publish's first
migration carries that fix (V1-OUT-53). This slice cites it and adds nothing.

---

## 6. Deliberately not in scope

- **Clay** — nothing: no adapter, routine, credential, connection row, switch,
  threshold or copy (V1-OUT-62).
- **Profile enrichment (V1-REV-13)** — `POST /person/enrich`, review-time, Tier 1,
  Owner A. A different call at a different moment for a different reason.
- **Crust sourcing search and profile-enrich adapters** — Owner A's, over the one
  shared Crust client module and the one key this slice also uses (E11). The
  contact-enrich adapter is this slice's.
- **Triage** — V1-TRI-13 "use my other email", reply matching, the Unmatched
  bucket. This slice reserves the command Triage will call (I4).
- **HeyReach export (V1-OUT-19)** — Publish's, including the manual
  bounced-member export from the Outreach row; this slice only produces the
  `linkedin_only` and `email_bounced` members it reads.
- **Sending mechanics** — enrolment, the cap, the dispatcher, webhooks, bounce
  detection; only the invalidation call crosses back (§4·L).
- **Any UI beyond status surfacing** — the facet the Members card and drawer
  render, the Settings card and its figures, one retry action. No address
  editing, no enrichment history sheet, no charts.
- **The batch endpoint, phone numbers, business emails, websites** — never
  requested.
- **A second verification vendor** — only if C7 fires, and then as a decision.

---

## 7. Decisions still open

None. E1–E15 closed every question the first revision carried; the only
remaining unknowns are facts about the provider, listed below, and none of them
changes a product rule — each fixes a parameter or a schema the architecture
must not guess.

### Verify before architecture

Items were **documented, not observed** in `docs/INTEGRATION_API_READINESS.md`
as of `5f00f87`. The probe's Phase A (the two free account calls, §4·H steps
1–2) ran on **2026-09-06** with operator approval and no person lookup; its
redacted findings are in `docs/plans/outreach/crust-probe-findings.md`. Ticked items
are Observed from that run; annotated items are part-answered. Phase B (one
enrich call) has **not** run; it waits on entitlement.

**Entitlement, as of 2026-09-06: `/person/contact/enrich` is `disabled` on the
account** (as is `/batch/person/contact/enrich`), with every field under it —
`contact.personal_emails.email`, `.status`, `.last_updated` — listed disabled.
Tharsihan is asking Crust to enable it and to answer the vocabulary, TTL,
per-miss billing and data-rights questions in writing.

**This is not a build blocker** (product owner, 2026-09-06). The slice is built
from the documented contract — the endpoints, the request and response shapes,
and the `contact.personal_emails[].status` field the account's schema confirms —
and tested with injected fake responses exactly as the Instantly and OpenAI
adapters are. Crust enabling the endpoint is a prerequisite only for the
**closing steps**: re-running Phase A (expect `enabled` plus an rpm), Phase B,
one live end-to-end run, and tightening the adapter's tolerant status and error
mapping to what is observed. Any difference between the documentation and the
live provider is confined to that mapping layer; nothing upstream of the adapter
changes.

- [x] **Entitlement.** `POST /person/contact/enrich` returned data, not `403`, for
      the selected account on 2026-09-10. The disabled 2026-09-06 observation is
      retained as historical account state.
- [x] **Discovery.** `GET /account/endpoints` lists per-endpoint entitlement with
      an `effective_rate_limit_rpm` each, and `GET /account/credits` reports
      remaining credits (350); neither returned `X-Credits-Used`, so both are free.
      H2, K4 and E13's cadence hold. Observed 2026-09-06.
- [x] **Response shape.** The synchronous envelope (`matched_on`, `match_type`,
      `matches[].confidence_score`, `person_data.contact.personal_emails[].email/status`)
      matched the documented shape for the one authorized call.
- [ ] **Status vocabulary.** Part-answered 2026-09-06: the account's schema lists
      a per-address `status` field on `contact.personal_emails[]` (and
      `business_emails[]`) beside `last_updated`, so C7's "no status field" case
      is not expected and the design holds once entitled. Its **values** are still
      only `deliverable` has now been observed; `catch_all`, `unknown` and
      `invalid` remain documented rather than observed.
- [ ] **Confidence scale.** What `confidence_score` values look like in practice and
      whether multiple matches for one URL occur (C4).
- [x] **Projection honoured.** The one request for the personal-email projection
      returned no business-email or phone arrays. This does not establish miss
      billing or behavior for every response shape.
- [ ] **Billing for a miss.** Whether an identity match with no personal email is
      billed — the readiness doc says this is not explicit. Changes the cost of a
      low hit rate and the credits-per-verified-email figure, not the behaviour.
- [x] **`X-Credits-Used` and a request id.** Part-answered 2026-09-06: the
      request-id header is `x-request-id`, present on both account calls (E8, E2).
      The 2026-09-10 billed call reported two credits and a request-ID header;
      the identifier value was discarded. Failure billing remains unknown.
- [x] **Rate-limit scope.** Part-answered 2026-09-06: limits are **per endpoint**
      (`effective_rate_limit_rpm` on each; `token_limit_rpm` null), not one
      account bucket, so contact-enrich pacing need not share with sourcing's
      `/person/search`. The contact call reported limit `15`, remaining `14` and
      reset `60` seconds. E10's lower ten-per-minute policy remains conservative.
- [ ] **`404` versus empty `200`.** Which the endpoint returns for an unknown URL;
      both are mapped to `not_found` (B5), but the fixture must show the real one.
- [ ] **URL form.** Which LinkedIn URL forms Crust accepts and whether it
      canonicalises `www.`, mobile and trailing-slash variants — decides whether
      B2 keeps sending the raw stored value or a normalised one.
- [ ] **Verifier TTL.** The vendor's written answer on what produces `deliverable`
      and its maximum age; replaces the 90-day default if given (E1).
- [ ] **Data rights.** A commercial API/data licence covering storage of personal
      emails for recruiting outreach, DPA, opt-out propagation and retention; the
      public Terms do not (readiness doc). Blocks storing anything, whatever the
      payload quality, and decides whether E2's cross-Company reuse stands.
- [ ] **Effective price per credit.** The account's actual rate, stored as a policy
      value before the money pair on the ledger is ever filled (E9).
- [ ] **Repository seams.** `ContactEnrichmentPort`'s comment describes a
      "reviewed Tier-1 cohort" — profile enrichment's rule, not this slice's; the
      registered target names `provena/publication.enrich.requested.v1` and
      `enrich-publication-v1` in `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` are
      targets, not code; `apply_company_suppression` sets `blocked` without a
      reason (Publish's migration fixes it). Correct the first two when the adapter
      lands.
