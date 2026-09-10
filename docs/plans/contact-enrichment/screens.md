# Contact enrichment — screens

| Field                    | Value                                                                       |
| ------------------------ | --------------------------------------------------------------------------- |
| Status                   | `Final — screens signed off by the product owner 2026-09-06 (revision 3.1)` |
| Companion to             | [`requirements.md`](./requirements.md) (Final, 2026-09-06)                  |
| Screens                  | V1-SCR-13 — Settings, one new card; V1-SCR-10 — strings only                |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                  |
| Last verified            | `2026-09-06`                                                                |

The product composition and copy decisions remain signed off. Technical
clarifications on 2026-09-06 below align retry eligibility, replay and incomplete
cost evidence with the accepted [revision-4 architecture](./architecture.md).

**Truthfulness correction — 2026-09-10.** A disconnected Crust probe records
connection and audit evidence but creates no durable operator-notification task.
SE5 therefore names the automatic connection retry instead of claiming that
Provena has notified somebody. This changes no connection state or recovery
behavior.

**No new routes, one new card, no dialogs.** Enrichment is plumbing (PRD §3.4:
"the CPL never touches any of this"), so almost everything it shows is a string
another card renders. This document is short on purpose.

---

## Where it sits

Enrichment appears in three places, and owns the pixels of only one:

```
/roles/[roleId]/outreach   Publish dialog  — "runs paid enrichment on these N"   (Publish's screen)
                           Members card    — one row per member, batch summary   (Publish's screen; this slice supplies the strings in §C–D)
/settings                  Crust Data card — connection + hit-rate figures       (this slice, §A–B)
/roles/[roleId]/candidates drawer          — contact section, read-only          (Candidates tab owner, not built; same strings as §C–D when it is)
```

The Members card and the Publish dialog — pending, taking-longer, failed with
retry, LinkedIn-only with export, blocked, the batch summary and its dismissal —
are specified in `docs/plans/publish/screens.md`, drafted in parallel. Nothing
there is duplicated here; this slice hands Publish a **status read** (member
status, latest attempt code, elapsed time) and the strings below, and Publish
decides layout. One vocabulary everywhere (M5): the pill says **LinkedIn-only**,
the words say **no verified email**, and every reason line below is the exact
text Publish's rows print.

---

## A · The Settings Crust Data card

A second instance of the shipped `ConnectionCard` in
`apps/web/src/features/settings/components/settings-screen.tsx`, beside the
Instantly one, with the same anatomy and nothing added to it:

- `Card size="sm"`; header = icon tile (`iconTone(status)` + `statusIcon`),
  `CardTitle` = _Crust Data_, `CardDescription` = one line (new key
  `Product.Settings.connections.crust.description`, intent: _Personal-email
  lookup for published candidates._), `CardAction` = one `Badge` with
  `badgeVariant(status)` and the text from
  `Product.Settings.connections.statuses.{pending|connected|degraded|disconnected|unavailable}`.
- `CardContent` = the shipped `ConnectionHealth` body in the shipped order:
  `notConfigured` paragraph when `pending`; `Alert variant="warning"` with the
  reason when `degraded`; `Alert variant="destructive"` with the reason plus
  an actionable connection-retry instruction when `disconnected`; then the
  `lastChecked {date}` / `neverChecked` line. Reasons come from `reasonKeys` →
  `reasons.{notConfigured|rateLimited|transient|unauthorized|unknown}`;
  this slice adds two keys, `reasons.notEntitled` and `reasons.creditsExhausted`,
  and maps its codes onto the five.
- Where Instantly renders its _Mailboxes_ `h2` (`type-section-title`) and
  counts, Crust renders the figures block (§B). That is the only difference.

Tones are the component's, fixed per status: connected green, **degraded amber**,
disconnected red, unavailable muted. No state overrides them (audit E1). The
card reads `provider_connections` for `crust` through a protected read
(requirements K5) and never shows an address, a URL, a name or the key.

| Id  | State                       | Badge (`statuses.*`) | Body, in the shipped order                                                                                                                                                                                                                                                                                                                      |
| --- | --------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SE1 | Not configured (no row)     | Not configured       | `notConfigured`: _Provena has not connected this provider yet._ No action; the key is an environment setting, not a form.                                                                                                                                                                                                                       |
| SE2 | Connected                   | Connected            | `lastChecked`: _Last checked {date}._ Then the figures block (§B) with its credits line: _{n} credits remaining_ when the provider reports one, otherwise _Credits not reported_.                                                                                                                                                               |
| SE3 | Endpoint disabled           | Degraded             | Warning alert, `reasons.notEntitled`: _Contact enrichment isn't enabled on the account. Ask Crust Data to enable it for `/person/contact/enrich`; publishing still works, and each published member shows "Enrichment failed · Contact enrichment isn't enabled on the account" until then._ Then `lastChecked`.                                |
| SE4 | Account issue during a run  | Degraded             | Warning alert with one reason line from the closed list below, then _Retry the batch from the Role's Outreach tab once this is fixed._ Then `lastChecked`. Appears the moment the failure is observed (E13), not on the next probe.                                                                                                             |
| SE5 | Disconnected (probe failed) | Disconnected         | Destructive alert: one of `reasons.unauthorized` / `reasons.transient` / `reasons.rateLimited` / `reasons.notConfigured`, followed by: _Check the provider configuration. Provena will retry this connection automatically._ Then `lastChecked`. This does not claim a durable operator notification that the connection probe does not create. |
| SE6 | Status unavailable          | Status unavailable   | `unavailable`: _Connection status is temporarily unavailable. Try again._ The read failed; nothing is inferred.                                                                                                                                                                                                                                 |

**The closed reason lines for SE3/SE4**, one per account-level code in
requirements V1-OUT-58/66, verbatim intent, each mapped in `reasonKeys`:

- `provider_authentication_failed` → `reasons.unauthorized` — _The provider
  refused Provena's credential._ (shipped string)
- `provider_not_entitled` → `reasons.notEntitled` — _Contact enrichment isn't
  enabled on the account._ (the same line as §C, so one string serves both)
- `provider_credits_exhausted` → `reasons.creditsExhausted` — _The Crust Data
  account has no credits left._ (the same line as §C)
- `provider_not_configured` → `reasons.notConfigured` — _The provider is not
  configured for this environment._ (shipped string)

Per-member codes (rate limited, unavailable, timed out, malformed, retries
exhausted, ambiguous, identifier missing) never reach this card; they are member
rows (§C).

> **Note, not screen copy.** SE3 is the account's actual state when this was
> written (requirements §7, probe Phase A findings); the card copy carries no
> date and no environment fact, and reads the same whenever the code recurs.

---

## B · The hit-rate figures

A block inside the Crust Data card, under the connection state, present in SE2
and SE3–SE5 (the figures are history and stay readable while the connection is
unhappy). Display only: no threshold, no comparison, no colour that means good
or bad, no mention of any other vendor (E5).

After the hundredth attempt:

```
Verified personal email rate

First 100                    72%   72 of 100 · locked 4 Sep
Last 100                     68%   68 of 100
Not counted                  errors 3 · couldn't check 1 · couldn't confirm the person 2
Credits per verified email   2.4   168 credits over 70 verified
Credits remaining            350
```

Before it — the state the mockup could not draw:

```
Verified personal email rate

First 100                    not yet · 37 of 100
Last 100                     not yet · 37 of 100
Not counted                  errors 1 · couldn't check 0 · couldn't confirm the person 0
Credits per verified email   2.2   62 credits over 28 verified
Credits remaining            412
```

| Id   | Element                                                                                                                                                                                                                                                                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SE7  | **Two rates**, each as a percentage **and** its raw fraction (requirements G2/G3). Until the hundredth qualifying attempt both rows read _not yet · {n} of 100_ with no percentage; at 100 the first row locks with its date and the second begins to roll. Never a percentage of fewer than 100.                                                      |
| SE8  | **Not counted**, one muted line: errors, couldn't check (ambiguous), couldn't confirm the person. Reported beside the rates, never inside them.                                                                                                                                                                                                        |
| SE9  | **Credits per verified email**, recorded credits divided by immutable verified-personal attempt count; later bounces affect the rates, not this denominator. Show the known fraction plus _{n} attempts with credits not reported_ when incomplete; _not yet_ with zero verified attempts. **Credits remaining** is the probe value or _not reported_. |
| SE10 | **Empty state** before any attempt: _No enrichment attempts yet._ One line, plus credits remaining; no zeros dressed as figures.                                                                                                                                                                                                                       |

The product figure (per batch, per Role) is not here; Publish renders it on the
Members card in its reserved slot (Publish D15).

---

## C · The per-member reason strings

Enrichment supplies one line per member outcome; Publish's row prints it in its
Detail column after the pill and words Publish owns (Publish PS20, PS26, PS27),
and the Candidates drawer prints the same line. Verbatim; one `en.json`
namespace so every surface reads one string. The rows below are laid out as
Publish's real table is — pill, words, detail — with no code column; the codes
behind each line are in the footnote.

**LinkedIn-only** — pill **LinkedIn-only**, words **No verified email**, then
the detail line (M5):

| Row reads                                                                        |
| -------------------------------------------------------------------------------- |
| **LinkedIn-only** · No verified email · No email found                           |
| **LinkedIn-only** · No verified email · Only a work email found — not used       |
| **LinkedIn-only** · No verified email · Found an email that failed verification  |
| **LinkedIn-only** · No verified email · Found an email that is invalid           |
| **LinkedIn-only** · No verified email · Couldn't confirm this is the same person |

**Enrichment failed** — pill **Failed**, words **Enrichment failed**, then the
detail line; _Retry batch_ on the batch summary where the line says so:

| Row reads                                                                             | What now                       |
| ------------------------------------------------------------------------------------- | ------------------------------ |
| **Failed** · Enrichment failed · Crust Data isn't configured                          | After configuration            |
| **Failed** · Enrichment failed · Contact enrichment isn't enabled on the account      | After Crust enables it         |
| **Failed** · Enrichment failed · Crust Data refused Provena's credential              | After the key is fixed         |
| **Failed** · Enrichment failed · The Crust Data account has no credits left           | After topping up               |
| **Failed** · Enrichment failed · Crust Data is rate limiting — will retry             | Nothing; automatic             |
| **Failed** · Enrichment failed · Crust Data didn't answer — will retry                | Nothing; automatic             |
| **Failed** · Enrichment failed · Crust Data timed out — will retry                    | Nothing; automatic             |
| **Failed** · Enrichment failed · Crust Data answered in a shape Provena doesn't trust | Retry batch                    |
| **Failed** · Enrichment failed · Crust Data rejected the request for this person      | Retry batch                    |
| **Failed** · Enrichment failed · Couldn't check — retry                               | Retry batch                    |
| **Failed** · Enrichment failed · Gave up after five tries                             | Retry batch when budget allows |
| **Failed** · Enrichment failed · No LinkedIn URL on record for this person            | Nothing; needs a profile       |
| **Failed** · Enrichment failed · Paused — the Role was archived                       | Retry batch after un-archive   |

> **Erratum 2026-09-07.** "Gave up after five tries" is illustrative. The budget is
> the stored policy values `enrichment_policy.retry_budget_attempts` and
> `retry_budget_hours` (5 and 24), counting admitted attempts per member in a rolling
> window across generations; where they differ from the literal here, the stored values
> govern (architecture §3.1, requirements V1-OUT-67).

A durable `dispatch_failed` work result uses the existing Failed / Enrichment
failed treatment with detail _Enrichment could not start — retry_ and the same
Retry batch action. This is a proven exhausted handoff failure, not the
fifteen-minute slowness signal. A lifecycle hold uses the existing Role-inactive
line even when no provider attempt exists.

Retry availability comes from the current generation's protected facet
(`allowed`, `after`, or `unavailable`), not the latest attempt alone. While the
rolling budget blocks admission, show its server-provided next eligible time;
posting an old generation cannot clear a newer halt. While unaffected members
or an admitted call are still running, keep Retry unavailable with the factual
detail _Finishing this batch_ or _Recovering an interrupted check_; show a time
only when the server knows one. A terminalized ambiguous result does not itself
disable explicit Retry forever. No new retry dialog or
per-member action is added.

"Will retry" lines carry no button; the worker is already scheduled. No second
word such as "still pending" appears under the pill (audit E2). The
elapsed-time line ("taking longer than usual", fifteen minutes) is Publish's,
from the shared policy value.

> Codes behind the lines, for the build and the tests, never shown: LinkedIn-only
> rows are outcomes `not_found`, `work_only`, `unverified` (including
> `catch_all`), `invalid`, and code `identity_uncertain`. Failed rows are, in
> order, `provider_not_configured`, `provider_not_entitled`,
> `provider_authentication_failed`, `provider_credits_exhausted`,
> `provider_rate_limited`, `provider_unavailable`, `provider_timeout`,
> `provider_response_malformed`, `provider_invalid_request`, `ambiguous`,
> `retries_exhausted`, `identifier_missing`, `role_inactive`; the additional
> no-call handoff reason is `dispatch_failed`.

**Blocked by the pre-call re-check** — `blocked` / `suppressed` — renders
Publish's V1-OUT-53 line, _Blocked — suppressed at {Company}_; this slice adds
nothing.

---

## D · The bounced member

After Sending calls the invalidation command (requirements §4·L) the member is
`blocked` / `email_bounced` with no selected address. Publish renders that pair
as **"Email bounced — no deliverable address"** (Publish V1-OUT-54, PS32) with
its one action on the Outreach row itself: **Add to export**, which opens
Publish's one-member export sheet (PS33a) scoped to this person alone, saying
why it is a decision — _This person was emailed once and the address bounced.
Exporting adds them to a HeyReach campaign you run by hand._ — with one action,
**Export 1 to HeyReach**. Nothing about the bounced member depends on the
Candidates drawer, which is not built.

This slice designs nothing on that row or in that sheet; it **supplies one
string** through the same status read the other reason lines travel on:

> _{address} · invalid since {date} · bounced_

Its consumer, when one exists, is the Candidates drawer's contact section (that
tab's owner decides placement), so a CPL reading a Triage thread can recognise
the address. Until the drawer lands the string is supplied and rendered nowhere.
Wherever it renders it is shown to an active Member on the Role's own page, one
member at a time, never in a list view, never selectable, never editable
(requirements F7). Requirements F7 says "Members card"; whether it should read
"drawer" is for the owner (E-4 in the decisions below).

---

## Accessibility

- Status is a word and a pill, never colour alone; the amber of SE3/SE4 is
  reinforced by the badge text _Degraded_ and the alert's reason line, exactly as
  the shipped component does it.
- The figures block is a `<dl>`: each rate is a term with the percentage and the
  fraction as its description, so a screen reader hears "First 100, 72 percent,
  72 of 100, locked 4 September". Percent signs are text, not glyph-only.
- A state change on the card (SE2 → SE4 during a run) is announced through a
  polite live region; the reason line is the announced text.
- "Will retry" and "Retry batch" are distinguishable without sight: the former
  is plain text, the latter a button with the batch named in its accessible
  name (_Retry enrichment for the 4 September batch_).
- The bounced-address string in §D is plain text with the `invalid since`
  phrase, not a struck-through style, so the meaning survives without CSS
  wherever its consumer renders it.
- All copy from `apps/web/messages/en.json`; dates through the existing
  relative-time formatting against `generatedAt`, not the client clock.

---

## Deliberately not screens

- **No manual address entry, edit or delete** (requirements V1-OUT-64). A typed
  address has no verification.
- **No raw payload viewer.** Raw payloads are not retained (E8); the redacted
  probe fixture is a test asset, not a screen.
- **No vendor picker, no Clay switch, no threshold copy** (E5, V1-OUT-62).
- **No enrichment history sheet.** The ledger is queryable; a per-member list of
  attempts is not a V1 need.
- **No per-Role Crust card.** The connection is global; the Role sees its own
  members and its product figure on the Members card, nothing about the vendor.
- **No "run enrichment" button.** Publish is the only trigger; retry is the
  only re-run, and it lives on Publish's batch summary.

---

## Signed screen decisions

Numbered as the round-1 screens review labelled them (E-1…E-4), plus the
mockup-audit decisions and two the reviews did not list. These are the signed
screen decisions; this technical clarification does not reopen them. The companion requirements now record the settled health tones.

1. **E-1 — The Crust card is a second `ConnectionCard`**, the shipped component
   with the shipped tones, statuses and reason strings, plus two new reason keys
   and a figures block where Instantly's mailbox counts sit. Degraded stays
   amber (audit E1); nothing is red but `disconnected`. Consistent with K5.
2. **E-2 — The figures block sits inside the Crust card** and stays readable
   while the connection is degraded or disconnected (SE3–SE5), rather than as a
   sibling card. Consistent with G4. Before the hundredth attempt both rate rows
   read _not yet · {n} of 100_ and never a percentage of fewer than 100.
3. **E-3 — "Endpoint disabled" is a distinct Degraded state (SE3)** written by
   the probe with code `provider_not_entitled`, using the same line §C uses on a
   member row; the operator instruction is the alert's second sentence (audit
   C11). Requirements K4 now names that code as one the probe can write; the
   provider must enable both the endpoint and required personal-email/status fields.
4. **M5 — One vocabulary:** pill **LinkedIn-only**, words **No verified email**,
   detail line from §C; the failed row is pill **Failed**, words **Enrichment
   failed**, detail line. Both docs and both canvases print the same strings
   from one `en.json` namespace; no "still pending" word (audit E2).
5. **No code column in any member-row table.** Publish's real table has pill,
   words, detail and what-now; codes live in §C's footnote for the build.
6. **E-4 — The dead bounced address is supplied as one string, rendered once.**
   This draft supplies it; the Candidates drawer's owner places it when that tab
   is built, and until then it renders nowhere. The bounced row's action is
   Publish's _Add to export_ → one-member sheet (PS32/PS33a), not the drawer
   (audit-2 N3). The signed placement remains the future Candidates drawer; the
   current Outreach row exposes no address. Requirements F7 is an access constraint,
   not authorization to add another address display to this slice.
7. **"Will retry" lines carry no button;** terminal attempt or durable work
   failures offer _Retry batch_ through the current generation's protected
   eligibility, and that button is Publish's. Budget-limited Retry names the
   next eligible time. Ordinary slow pending remains informational.
8. **SE5 renders `disconnected` plus a reason** the way the shipped Instantly
   card does. V1-OUT-66 now distinguishes the no-row _Not configured_ state
   from observed _Disconnected_ with its reason.
