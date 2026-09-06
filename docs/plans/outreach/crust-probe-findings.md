# Crust Data probe — Phase A findings (2026-09-06, operator-approved, no person lookup)

Two free account calls (`GET /account/endpoints`, `GET /account/credits`), key from `.env.local`.
Report (redacted): scratchpad `crust-probe-report.json`. Phase B (one enrich call) NOT run.

## Findings

- **`/person/contact/enrich` is `disabled` on this account** (and `/batch/person/contact/enrich`).
  Every field under it is listed as disabled, including `contact.personal_emails.email`,
  `.status`, `.last_updated`. Ruling (Tharsihan, 2026-09-06): NOT a build blocker. Build from the documented contract with fake
  responses; Crust enabling the endpoint is needed only for Phase B, one live run, and tightening the
  adapter's status/error mapping.
- **The schema confirms the load-bearing assumption**: a per-address `status` field exists on
  `contact.personal_emails[]` and `contact.business_emails[]`, alongside `last_updated`. The
  design (Crust's status as verification) is sound once entitled; the status VOCABULARY is still
  unobserved.
- Enabled for this account: `/person/search` (30 rpm), `/person/enrich` (15 rpm), `/company/search`
  (30), `/company/enrich` (15), `/company/identify` (30), `/job/search` (30), `/web/*/live` (10),
  autocompletes (300). Disabled: all `/batch/*`, `/person/contact/enrich`, several others.
- Rate limits are **per endpoint** (`effective_rate_limit_rpm`), not a single account bucket —
  so contact-enrich pacing (E10) need not share with sourcing's `/person/search`. Confirm the
  contact-enrich rpm once enabled; 10/min stays the default until then.
- Credits remaining: 350 (`account.credits`). Discovery and credits calls returned no
  `X-Credits-Used` header → free, as assumed. `x-request-id` header present on both.
- `/account/endpoints` top-level: `api_version`, `token_limit_rpm` (null), `endpoints[]`.

## Actions

- Tharsihan: ask Crust to enable `/person/contact/enrich` (personal emails, with status) on the
  account; ask for the status vocabulary, verifier TTL, per-miss billing, and data-rights terms
  in writing (Enrichment §7 checklist).
- Then re-run Phase A (expect `enabled` + rpm) and Phase B once with an operator-chosen URL.
