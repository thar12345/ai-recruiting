# Instantly verification spike — findings (2026-09-06 UTC; COMPLETE, cleaned up 03:19)

Operator-owned sender mailbox (Workspace, warm-up OFF) → operator-owned throwaway Gmail.
Campaigns named `provena-spike-*`; all six campaigns and the webhook deleted 03:19 (list shows 0 remaining). Evidence (redacted): scratchpad
`instantly-spike-evidence.jsonl`, `receive.log`. Ids: C1 2791d394 (weekday window, draft),
C2/C2' d6ba01ba + 449dd61a (same-name pair), C3 416fa6ad (no limits), C4 348515a3 "live"
(hours, all-day, active), C5 3a6533af "fast" (minutes, active). Webhook 01a0747c (all_events).

## Observed so far

- **No idempotency by name.** Creating a campaign twice with the same name → two campaigns.
  Provena must store the provider campaign id it created and reconcile by listing (S1/D2 hold).
- **Campaign limit fields:** when omitted, the campaign read omits `daily_limit`/`daily_max_leads`
  entirely — the default is not observable via API. When set (50/50) they land and show in the UI
  ("Max new leads 50 per day"). → S2 (set explicitly) confirmed as the only safe choice.
- **Account read:** connected mailbox shows `daily_limit: 30` (Instantly's default for a connected
  account), `warmup_status: 0`, `provider_code: 2`. No sending-gap field on the account object.
- **Lead dedupe is per campaign:** adding the same email twice to one campaign → `duplicated_leads: 1`,
  `leads_uploaded: 0`. Same email into a second campaign → accepted (`leads_uploaded: 1`). Bulk-add
  response carries counts only (`leads_uploaded`, `in_blocklist`, `duplicated_leads`, `skipped_count`,
  `invalid_email_count`), no per-lead ids — readiness doc was wrong on this point.
- **Leads can be added to an active campaign** without re-activation; campaign stays status 1 and the
  new lead gets step 1 scheduled. → V1-OUT-74 late publish is plumbing-simple.
- **Webhooks:** `POST /api/v2/webhooks` with `event_type: all_events` → 200, `status: 1`. Our
  caller-chosen `Authorization` header is delivered verbatim (`authorization_matched: true`).
  Payload keys observed: `event_type`, `timestamp`, `campaign_id`, `campaign_name`, `lead_email`,
  `step`, plus a test payload for `webhook-test`. Event names observed: `test_event`,
  `email_sent`, `email_bounced`. Receiver returned 500 on the first three deliveries; **both real-event retries arrived exactly
  one hour later (03:17:45 / 03:17:51) with the ORIGINAL event `timestamp` in the payload**, so
  ordering by event time survives a retry. The `test_event` was not retried.
- **Bounce:** `email_sent` → `email_bounced` 6 s later for a non-existent address on our own
  domain (Workspace 550). Hard-bounce webhook exists and is fast.
- **Send pacing:** campaign "Sending pattern" defaults are **9 min minimum gap + up to 5 min
  random** between emails, and the gap is **per campaign, not per account** (C4 and C5 sent
  33 s apart from the same mailbox; C4's own sends were exactly 9:00 apart). Our step `delay` is a
  floor; Instantly picks the minute. Implication: 30 sends × 9–14 min ≈ 4.5–7 h → 30/day is near
  the practical ceiling for an 8-hour window from one campaign; and with one campaign per mailbox
  (S1) Instantly does not pace across a mailbox's campaigns — Provena's release must (S9).
- **`delay_unit`** accepts `minutes|hours|days` (SDK-confirmed); minutes used for C5.
- **Pause/edit/resume:** pause → status 2; PATCH sequences accepted while paused; resume → status 1;
  in-flight lead stays active with step 1 on record. Whether step 2 re-reads copy: pending
  (marker `[edited]` on C4 step 2, due ~03:27 UTC).
- Lead read (`POST /leads/list` by campaign + contacts) returns `status`, `status_summary.lastStep`
  (`from`, `stepID` like `0_0_0`, `timestamp_executed`), `timestamp_last_contact`,
  `email_reply_count`, and the custom `payload` keys we set (`provena_enrollment_id` survives).

- **THREADING CONFIRMED (D6 primary path).** C5 step 2 arrived with `In-Reply-To:` and
  `References:` set to step 1's `Message-ID`, subject `Re: <step-1 subject>`, and Gmail shows one
  conversation. Instantly also quotes the previous message beneath the follow-up (gmail_quote
  block) — reads as a human reply. Subject-per-step fallback is not needed.
- **Bare text is stripped from bodies.** Bodies sent as text + `<br/>` rendered as the `<br/>`s
  only — every text node outside an element was dropped by Instantly's renderer. Copy must be
  handed over as element-wrapped HTML (`<p>…</p>`), which the campaign-sequences document model
  already produces. **Confirmed:** C6's `<p>`-wrapped step 1 rendered every line faithfully (greeting, body, `<br/>`-split signature).
- **PATCH sequences while ACTIVE is accepted** (200, campaign stays status 1) — the API does not
  force a pause to edit copy; Provena's pause→edit→resume is a product rule, not a provider one.
- Sender domain observation: the operator's own domain had `SPF: NONE` / `DMARC: FAIL` at Gmail —
  unrelated to Instantly DFY domains (Instantly provisions their DNS) but fix for useprovena.ai.
- **Webhook delivery log (`GET /webhook-events`)**: every delivery has a stable `id`, `status_code`,
  `success`, `retry_count`, `will_retry`, `retry_group_id`, `timestamp_next_retry`. Failed
  deliveries (our 500s) are retried **one hour later** (02:17 → 03:17). → Provena dedupes inbound
  webhooks by Instantly's event id; a receiver outage of under an hour is recovered by the retry,
  longer ones by polling this endpoint (V1-OUT-80 reconcile).
- **Reply webhook (`reply_received`)** fired ~1 min after the recipient replied to step 2. Payload
  keys: `campaign_id`, `campaign_name`, `email_account`, `email_id`, `email`, `event_type`,
  `is_first`, `lead_email`, `reply_html`, `reply_subject`, `reply_text`, `reply_text_snippet`,
  `step`, `timestamp`, `unibox_url`, `variant`, `workspace`, **and the lead's custom payload
  fields (`provena_enrollment_id`)** — so reply→enrollment matching is by Provena's own id, no
  email-address matching needed. Note `step` read 1 for a reply to step 2 (semantics to confirm).
  Lead read still `status: 1 active`, `email_reply_count: 0` 40 s after the webhook — status
  update lags the event; stop-on-reply observed by whether step 3 fires (pending).
- **Stop-on-reply confirmed, immediate.** The lead Instantly matched the reply to went
  `email_reply_count: 1`, `status: 3 completed`, `timestamp_last_reply` = the reply's arrival,
  within the same second as the `reply_received` webhook; its remaining step will not send.
- **Replies are matched by the replying address, not by thread.** A Gmail reply to the `+fast`
  alias was sent from the base address, so Instantly attached it to the base-address lead in a
  DIFFERENT campaign on the same mailbox; the `+fast` lead then received step 3 and fired
  `campaign_completed_for_lead_without_reply`. Implications: (a) a candidate replying from an
  address other than the one we wrote to may not be attached to any lead and may fire no reply
  webhook → Sending/Triage need an "unmatched email reply" path (PRD assumes email replies always
  arrive tied to the lead); (b) never enrol the same address in two campaigns on one mailbox
  (`lead_duplicate` handling must cover the same person across Roles at one Company, S1/S6);
  (c) plus-addressing cannot be used for reply tests.
- **`status: 3 completed` is the same for replied and finished-without-reply.** Distinguish by
  `email_reply_count` / `reply_received` vs the `campaign_completed_for_lead_without_reply` event.
  Event names observed so far: `email_sent`, `email_bounced`, `reply_received`,
  `campaign_completed_for_lead_without_reply` (the readiness doc's "sequence-completed" name was
  wrong), plus `test_event`.
- Reply event `step` = the step the matched lead was on (1 here), not the step replied to.
- **Stopping a lead:** `POST /leads/update-interest-status` (interest -1) → **202 accepted**; the
  lead reads `lt_interest_status: -1` while `status` stays `1 active` for now, and Instantly fires a
  `lead_not_interested` webhook for our own write (Provena must ignore/dedupe events it caused).
  **Durable:** the stopped lead's step 2 window (02:46–02:51) passed with no send, and the lead later read `status: 3 completed` — interest-status is the stop path to build on. `DELETE /leads/{id}` →
  **400 Bad Request** for a completed lead (reason not exposed) — not a usable stop path; the
  interest-status route is the one to build on, with `stop-lead` verified by absence of later sends.
- **`campaign_completed`** (campaign-level) fired ~9 min after the fast campaign's last lead
  finished — and fired AGAIN when a later-added lead finished (03:16), so it is emitted every time
  a campaign runs out of live leads, not once; treat as idempotent/informational — separate from the per-lead `campaign_completed_for_lead_without_reply`. With one
  provider campaign per mailbox (S1) this event means "this mailbox's campaign has no live leads",
  and Provena should treat it as informational **Verified:** a lead added to the `completed` campaign was accepted and received step 1 ~3.5 min
  later with NO re-activate call; the campaign then read `active` again. `completed` is a derived
  label, not a stop — late publishes need no re-activation (V1-OUT-74 holds).
- In-flight delay edit: C4's step delays were PATCHed from hours to minutes at 02:42 while active
  (200, stays status 1); **the already-enrolled `+nofirst` lead WAS rescheduled, with lag**: its step 2 (originally due ~03:35 on the hour delay) went at 03:02:11 — ~20 min after the PATCH, not at the next 9-min slot. In-flight delay edits apply to enrolled leads on Instantly's slow re-evaluation tick (observed ≈20 min). **Copy edits reach enrolled leads too:** that step 2 rendered "Step 2 follow-up. [edited]" — the body PATCHed after enrolment was what went out. In-flight edits (delay and copy) apply to enrolled leads on the slow tick; Provena's pause→edit→re-tick→resume must assume the new version reaches members mid-sequence (V1-OUT-78: record the version in force at each send).
- **Empty first name:** the `{{firstName}}` token rendered as nothing (no literal token leaked)
  when the lead had no first name. Provena never sends without one (V1-OUT-76), but the provider
  failure mode is a blank, not a visible template string.
- Threading held on the live campaign too (steps 2 and 3 under step 1 for the `+nofirst` lead).

## Not observable in this spike (documented as such)

- `campaign_completed` event. - Cannot observe: spam complaint, `lead_unsubscribed`, `account_error`, warm-up series (R1).

## Operator follow-ups

- Disconnect `the operator’s own work mailbox` from Instantly and revoke the spike API key (it passed
  through the chat transcript).
- Add an SPF record for useprovena.ai (Gmail showed `SPF: NONE`, `DMARC: FAIL`).
- Place the pilot DFY order (R1) when ready: it answers the warm-up series, `account_error`
  shape, and weekend deferral over a real week.
