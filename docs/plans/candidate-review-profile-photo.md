# Candidate profile photo on the review screen — implementation plan

| Field                    | Value                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Status                   | `Active`                                                                                                                                   |
| Owner                    | Shivam Suri                                                                                                                                |
| Tracking                 | [PRO-323](https://linear.app/provena-os/issue/PRO-323/candidate-review-card-never-shows-the-provider-profile-photo); PRD V1-REV-11         |
| Target                   | Candidate review (the screen a Member reaches from a completed Sourcing run)                                                               |
| Target branch            | `main`                                                                                                                                     |
| Verified repository base | `f8e08483c09e9eb128d1a8da976f521c239d34c8`                                                                                                 |
| Last verified            | `2026-10-05`                                                                                                                               |
| Review cadence           | Re-verify section 2 after any change to the Search normalizer, the Crust search adapter, the snapshot contract or the review screen header |

> **Update (2026-10-08, PRO-332):** the review screen (`review-screen.tsx`) was removed; the photo now renders on the results card view (PRO-331). References below to the review screen are dated evidence.

## 1. Outcome

A Member reviewing a sourced candidate sees that candidate's LinkedIn profile
photo in the card header where the initials placeholder ("MB") renders today.
The photo is the one the provider already returns with every Search row, so
it costs nothing extra per candidate and arrives with the run; a candidate
without a photo keeps the initials, and the card never waits on or breaks for
an image (PRD V1-REV-11).

### Success measures

- On a run completed after the fix, every kept row whose Search response
  carried a photo renders it on the review card; the fallback initials render
  only when the provider had no photo or the image fails to load.
- No new provider call, credit spend, migration or Member-facing control is
  needed to show it.
- The photo URL never reaches a model request, an event, a log or the
  identity-stripped projections (`preview_people`, the profile judge).

## 2. Current evidence

The surprising finding: the feature is already built at every layer, and the
screenshot shows initials because the ingestion step reads the photo from the
wrong place in the provider's response. This is a defect to fix, not a slice
to add.

| Claim                                                                                                                                                                                                         | Evidence                                                                                                                                                                                                                                                                                                                                            | Source/path                                                                                                                                                                                                                                                                                    | Verified at           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| The review card already renders a photo when the saved profile has one, with initials as the fallback.                                                                                                        | `<AvatarImage src={p.photoUrl ?? undefined} alt="" />` beside `<AvatarFallback>{initials(p.fullName)}`. Base UI's `Avatar.Image` shows the image only once it loads; any failure shows the fallback.                                                                                                                                                | `apps/web/src/features/roles/components/review-screen.tsx:277-283`, `apps/web/src/components/ui/avatar.tsx`                                                                                                                                                                                    | `f8e08483` 2026-10-05 |
| The browser suite already proves a photo renders and a broken one falls back to initials.                                                                                                                     | Fixture rows carry `https://images.example.test/alexandra.jpg` and `.../broken.jpg`; the spec routes the first and aborts the second, then asserts `img[src=...]` is visible with `naturalWidth > 0`.                                                                                                                                               | `apps/web/e2e/candidate-review.spec.ts:92-97,124-131,157-166`                                                                                                                                                                                                                                  | `f8e08483` 2026-10-05 |
| The review read and its decoder carry `photoUrl` (https only, at most 2048 characters) from the snapshot's `profile_json`.                                                                                    | `CandidateReviewProfile.photoUrl`; `photoUrl: https(value.photoUrl)`; a `javascript:` URL decodes to null.                                                                                                                                                                                                                                          | `packages/application/src/candidate-review.ts:104,394-402,603`, `packages/application/test/candidate-review.test.ts:9-47`                                                                                                                                                                      | `f8e08483` 2026-10-05 |
| Persistence stores the photo on the snapshot, on the person and inside the immutable `profile_json`.                                                                                                          | `photo_url_value := row_value ->> 'photoUrl'`; inserted into `app.people` and `app.person_profile_snapshots`; `people.photo_url = coalesce(new, old)`.                                                                                                                                                                                              | `supabase/migrations/20260930000000_sourcing_judgement_requirements.sql:529,635-641,679-689,698-718`; columns from `20260830224500_add_review_evidence_and_company_facts.sql`                                                                                                                  | `f8e08483` 2026-10-05 |
| The snapshot contracts (v3, v4) and the normalized/scored row schemas already declare `photoUrl`.                                                                                                             | `photoUrl: z.url().max(2048).refine(https).nullable()`; both snapshot schemas are `.strict()`.                                                                                                                                                                                                                                                      | `packages/contracts/src/sourcing-profile.ts:118-122,215-219`, `packages/contracts/src/sourcing-run.ts:231,378`                                                                                                                                                                                 | `f8e08483` 2026-10-05 |
| The Search request asks the provider for the photo.                                                                                                                                                           | Projection V1 lists `professional_network.profile_picture_permalink`; the adapter rewrites it on the wire to `basic_profile.profile_picture_permalink`, and the adapter test pins that wire list.                                                                                                                                                   | `packages/integrations/src/crust/professional-search-contract.ts:16`, `search-field-aliases.ts:1-14`, `professional-search.ts:161`, `test/crust/professional-search.test.ts:94-110`                                                                                                            | `f8e08483` 2026-10-05 |
| **The normalizer reads the photo from `professional_network`, not from `basic_profile`, so the value it stores is always null on a real response.**                                                           | `readUrl(professionalNetwork.profile_picture_permalink, maxUrlLength)`; `basic_profile` is read for name, headline, title and location but never for the photo. No commit in the file's history ever read `basic_profile.profile_picture_permalink`.                                                                                                | `packages/application/src/sourcing-run-normalizer.ts:308,345-347,363-366`                                                                                                                                                                                                                      | `f8e08483` 2026-10-05 |
| The alias module says the response nests the photo under `basic_profile`, and the integration contract says the normalizer accepts it from there. The code does not.                                          | "the wire response nests the profile photo under the same `basic_profile` object every other identity field uses"; "The normalizer accepts current Search photos from `basic_profile`". That doc sentence predates this normalizer (it described the deleted A5 Strategy-lane one).                                                                 | `packages/integrations/src/crust/search-field-aliases.ts:2-6`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md:1032-1040`                                                                                                                                                                           | `f8e08483` 2026-10-05 |
| The account's own response-field permissions for `/person/search` list `basic_profile.profile_picture_permalink` as enabled and do not list `professional_network.profile_picture_permalink` at all.          | Free `GET /account/endpoints` (`include_fields`) through the Crustdata MCP wrapper, zero credits. Permission lists are response-field lists, so the Search response can only carry the photo under `basic_profile`. `/person/enrich` enables both paths; `professional_network.profile_picture_url` (the raw provider-CDN URL) is disabled on both. | Crustdata account metadata, API `2025-11-01`, read 2026-10-05 (not stored in the repository)                                                                                                                                                                                                   | 2026-10-05            |
| Every fixture and fake in the repository places the photo under `professional_network`, which is why no test catches the mismatch.                                                                            | `professional_network: { profile_picture_permalink: ... }` in the synthetic row, the preview envelope, the testkit fakes, the browser fixture and the normalizer unit test.                                                                                                                                                                         | `packages/integrations/test/fixtures/crust/sourcing-search-row.ts:76-77`, `preview-people.ts:75-76`, `packages/testkit/src/sourcing-run-fakes.ts:106-107`, `apps/workflows/testkit/sourcing-run-browser-fixture.ts:189-190`, `packages/application/test/sourcing-run-normalizer.test.ts:22-23` | `f8e08483` 2026-10-05 |
| The identity-stripped model projection rebuilds every object from an allow-list and never includes `photoUrl`; the stored preview keeps only name, title, company and LinkedIn URL.                           | `toModelPreviewSample` lists seven keys; the projection test asserts `photoUrl` is excluded.                                                                                                                                                                                                                                                        | `packages/application/src/sourcing-profile-projection.ts:7-19`, `test/sourcing-profile-projection.test.ts:69-88`, `sourcing-chat-tools.ts:817-830,1096`, `sourcing-run-evaluation.ts:347`                                                                                                      | `f8e08483` 2026-10-05 |
| The web app sets no Content-Security-Policy and no `images.remotePatterns`; remote avatars load as plain `<img>` through the Avatar primitive today (shell, Members, Company avatar).                         | No `headers()` in `next.config.ts`, no headers in `vercel.json`, `proxy.ts` only refreshes sessions. The shell, Members list and Company avatar set `referrerPolicy="no-referrer"`; the review card does not.                                                                                                                                       | `apps/web/next.config.ts`, `apps/web/vercel.json`, `apps/web/src/proxy.ts`, `components/product/app-shell.tsx:176-185`, `features/companies/components/company-avatar.tsx`                                                                                                                     | `f8e08483` 2026-10-05 |
| PRO-265 recorded the display decision this plan keeps: direct browser image loading through the Avatar primitive, fallback on failure, no server image proxy and no provider fetch per card.                  | "Use direct browser image loading through the existing Avatar primitive with fallback on failure; no new server image proxy or provider fetch."                                                                                                                                                                                                     | `docs/plans/pro-265-candidate-profile-review.md:197-202`                                                                                                                                                                                                                                       | `f8e08483` 2026-10-05 |
| Snapshots are immutable except for the one redaction transition, so a fixed normalizer cannot repair rows already saved; a changed photo changes `content_checksum`, so a re-seen person gets a new snapshot. | `private.protect_person_profile_snapshot` permits only `(profile_json, profile_redacted_at)` to move to the `{"redacted":true}` marker; the snapshot key is `(provider_connection_id, external_profile_id, content_checksum)`.                                                                                                                      | `supabase/migrations/20260925120000_sourcing_checklist_bands.sql:645-702`, `20260830020852_create_v1_product_schema_baseline.sql:1235-1273`                                                                                                                                                    | `f8e08483` 2026-10-05 |
| A rescore or Find-more continuation reuses the parent run's snapshots and never re-normalizes, so fixing ingestion changes only runs that scan new pages.                                                     | `load_sourcing_rescore_batch` reads the parent snapshot; carry-forward copies `profile_snapshot_id`.                                                                                                                                                                                                                                                | `supabase/migrations/20260929000000_sourcing_run_lineage.sql:689-700,2540-2595`, `packages/application/src/sourcing-checklist-rescore.ts:73-91`                                                                                                                                                | `f8e08483` 2026-10-05 |

### 2.1 Where a LinkedIn headshot can come from

The user-facing ask is "their LinkedIn headshot". Provena never reads LinkedIn
itself; what it can show is the copy of that headshot its data provider holds.
Options researched on 2026-10-05:

| Option                                                                                        | Cost and shape                                                                                                                                                                                                                                                                                                                                                                            | Verdict                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Crustdata Search, `basic_profile.profile_picture_permalink`**                            | Already requested on every scan page at no extra cost (0.03 credits a row either way). The provider documents the permalink as a copy it hosts itself (`crustdata-media.s3.us-east-2.amazonaws.com/person/...`), stable rather than signed, nullable per person.                                                                                                                          | **Use this.** It is the source PRD V1-REV-11 expected ("the search-level payload … stored when the candidate is surfaced"), the request already asks for it, and the account enables it. Only the normalizer's read path is wrong.                                        |
| B. Crustdata `/person/enrich`                                                                 | 1 credit a person, 15 requests a minute on this account; returns the same permalink.                                                                                                                                                                                                                                                                                                      | Do not use for the batch. V1-REV-11 says never make a fill call for the batch, and the review screen reads the run's saved profile without paid enrichment. At most a future owner-authorized backfill of specific candidates (section 8).                                |
| C. Crustdata `professional_network.profile_picture_url` (the raw LinkedIn CDN URL)            | Disabled on this account for Search and Enrich. Elsewhere these are signed `media.licdn.com` URLs whose `e=` parameter is a Unix expiry; after it they answer 403 and the avatar breaks.                                                                                                                                                                                                  | Not available and not wanted: a stored copy would go dark within weeks.                                                                                                                                                                                                   |
| D. LinkedIn directly (public page scrape or the LinkedIn API)                                 | Scraping breaches LinkedIn's terms; the API only returns the picture of the member who authorized the app.                                                                                                                                                                                                                                                                                | Out of the question for a batch of sourced candidates.                                                                                                                                                                                                                    |
| E. Copy the bytes into a private Storage bucket and serve them through an authenticated route | Workers hold no Storage credential today (`apps/workflows` connects to PostgreSQL only; the web runtime deliberately has no service-role key), the hardened HTTPS fetch is scoped to JD extraction by ADR 0007, and every bucket needs Member-scoped RLS, redaction alongside filtered snapshots, backup classification and an attachment route modelled on the HeyReach export download. | Not now. It reverses PRO-265's recorded decision and needs a new credential boundary and an ADR for a provider-hosted, stable URL whose absence the existing fallback already covers. Recorded as an open decision (section 8) with the conditions that would justify it. |

The provider's hosting claim for option A comes from Crustdata's published
documentation (data dictionary and the person-search reference, read through
web search results on 2026-10-05, because `docs.crustdata.com` is not reachable
from this environment) and from the free account-metadata read above. No paid
response from the workflows-selected key has been inspected for this plan;
section 5 (P0) names the one bounded probe that would make it observed rather
than documented evidence.

### 2.2 P0 observation (2026-10-05)

One `POST /person/search` through the vendor's MCP wrapper
(`crustdata_people_search_db_v2`, `limit: 1`, the production identity fields
including `basic_profile.profile_picture_permalink`, API `2025-11-01`) spent
0.03 credits (balance about 313 before and after) and returned the photo
**under `basic_profile`**, as `basic_profile.profile_picture_permalink`. The
URL's host is `crustdata-media.s3.us-east-2.amazonaws.com`, the path is
`/person/<64-hex-digest>.jpg`, and it carries no query string, so no signed
expiry. The response had no `professional_network` object at all. Nothing
else from the response is recorded. This is observed evidence for the
account the wrapper uses, not a filter grant and not proof for the
workflows-selected key, which the P1 live run exercises.

### Known gaps and assumptions

- **Response shape observed through the vendor wrapper, not this adapter.**
  Section 2.2 settles the path. The fix in P1 still reads `basic_profile`
  first and keeps the `professional_network` path as a fallback for any
  receipt that carried it, and the fixtures move to `basic_profile` only.
- **Historical runs stay on initials.** Snapshots are immutable and nothing
  re-normalizes them. Rows saved before the fix keep `photoUrl: null` until
  the same person is returned by a later scan with a different snapshot
  content. Whether to backfill is an open decision (section 8).
- **Provider coverage is partial.** The readiness ledger already records the
  field as "enabled but nullable" on the observed account. Some candidates
  will legitimately have no photo; the initials fallback is the designed
  behaviour, not a failure.
- **The integration contract overstates the code.** `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`
  says the normalizer accepts Search photos from `basic_profile`; P1 makes
  that true and leaves the sentence standing. `docs/INTEGRATION_API_READINESS.md:2224`
  still says no image field is named in documented Search output; P1 retires
  that row.

## 3. Scope

### In scope

- Read the photo from the path the provider actually returns, in the one
  normalizer every Search path shares (single-batch run, paged scan, chat
  preview and estimate).
- Align every fixture and fake with the observed response shape so the
  mismatch cannot return silently.
- Match the review card's image attributes to the other avatars
  (`referrerPolicy="no-referrer"`, async decoding) so the candidate's URL is
  not sent as a referrer to the provider's CDN.
- Prove it end to end: unit, provider-free integration, browser and one
  provider-backed local run.
- Correct the documents that describe this boundary.

### Non-goals

- Showing photos on the Sourcing results table, the Outreach Members table or
  the Candidates tab. Neither reads `photoUrl` today; adding it is a separate,
  small follow-up once the review card proves the source.
- Company logos (V1-REV-11's second half) remain blocked on the Crunchbase
  gate.
- Any paid enrichment, per-card provider fetch, image proxy, Storage bucket or
  worker (options B and E above).
- Backfilling photos onto snapshots saved before the fix.
- A migration. No table, column, function or schema floor changes.

### Constraints

- The photo URL is personal data and stays where it already lives: the
  immutable snapshot, `app.people.photo_url` and the Member's own screen. It
  must not enter an event, a log, a model request or the stored chat preview.
- Provider network calls stay outside database transactions and inside the
  existing worker steps; this plan adds none.
- Paid probes are owner-authorized and bounded; P0 names its exact cost.

## 4. Sources and decisions

| Question                                                      | Authority                                                                                   | Consequence for this plan                                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Should the card show a photo, and where does it come from?    | PRD V1-REV-11, V1-REV-2, V1-SRC-7                                                           | Yes; from the search-level payload saved when the candidate is surfaced, with an initials placeholder when missing.   |
| May the card fetch an image through a proxy or per candidate? | `docs/plans/pro-265-candidate-profile-review.md` (display decision)                         | No. Direct browser loading through the Avatar primitive with fallback; no proxy, no provider fetch per card.          |
| Which provider field and path?                                | `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` Search photo alias paragraph                    | The durable field identity is `professional_network.profile_picture_permalink`; the wire path is `basic_profile....`. |
| May review spend credits?                                     | AGENTS.md boundary ("Review reads the run's saved profile without paid profile enrichment") | No fill call; option B is excluded.                                                                                   |
| What may reach the model?                                     | `docs/DATABASE_ARCHITECTURE.md` snapshot allow-list; `sourcing-profile-projection.ts`       | `photoUrl` stays out of every model projection; P1 adds no new projection path.                                       |

## 5. Delivery graph

```text
P0 (owner-run probe, evidence only)
└──► P1 (fix, tests, docs, live proof)
```

| ID  | Outcome                                                             | Branch                       | Base branch/PR | Base SHA                                   | Depends on | Owner       | Status | PR  |
| --- | ------------------------------------------------------------------- | ---------------------------- | -------------- | ------------------------------------------ | ---------- | ----------- | ------ | --- |
| P0  | One bounded Search probe records where the photo sits in a response | N/A (evidence in this plan)  | N/A            | `f8e08483c09e9eb128d1a8da976f521c239d34c8` | N/A        | Shivam Suri | Done   | N/A |
| P1  | Review card shows the provider photo for newly scanned candidates   | `claude/sharp-edison-qwlz0b` | `main`         | `f8e08483c09e9eb128d1a8da976f521c239d34c8` | P0         | Shivam Suri | Active | N/A |

P0 is evidence, not code: P1 can start without it because its read order is
correct under both shapes, but P0 decides the fixture shape and lets the
readiness ledger say "observed" rather than "documented".

## 6. Slice details

### P0 — Observe the photo path in one real Search response

**Outcome:** The plan records, from one real response, the object the photo
sits under and the host of its URL.

**Owned paths and resources:** Crustdata account credits (bounded); this plan's
section 2 and `docs/INTEGRATION_API_READINESS.md`.

**Behaviour and boundaries:**

- One `POST /person/search` (or the vendor MCP wrapper's
  `crustdata_people_search_db_v2`) with `limit: 1`, requesting the existing
  V1 projection and a filter that returns a person with a photo. Cost: about
  0.03 credits, as the two earlier bounded probes recorded.
- Record only: the key path (`basic_profile.profile_picture_permalink` or
  `professional_network.profile_picture_permalink`), the URL's host, whether the
  URL carries any expiry-looking query parameter, and the `x-credits-used`
  value. No name, id, URL path or image enters the repository.
- Owner-authorized: it is a paid provider read, like the 2026-09-19 probes
  that pinned the row shape.

**Acceptance criteria:**

- [x] Section 2 of this plan carries the observed path and host with the date (section 2.2).
- [ ] `docs/INTEGRATION_API_READINESS.md` names the photo field's observed
      path and the "enabled but nullable" entitlement with the new date.

### P1 — Read the photo where the provider puts it, and prove the card shows it

**Outcome:** A run completed after this change saves each row's photo
permalink, and the review card renders it, with initials only when the
provider had none or the image fails to load.

**Base branch/PR:** `main`

**Base SHA:** `f8e08483c09e9eb128d1a8da976f521c239d34c8`

**Depends on:** P0 (for fixture shape and ledger wording; not blocking)

**Owned paths and resources:**

- `packages/application/src/sourcing-run-normalizer.ts` — the one Search
  normalizer every path shares; owns the read order.
- `packages/application/test/sourcing-run-normalizer.test.ts` — the regression
  case.
- `packages/integrations/test/fixtures/crust/sourcing-search-row.ts`,
  `preview-people.ts`, `packages/testkit/src/sourcing-run-fakes.ts`,
  `apps/workflows/testkit/sourcing-run-browser-fixture.ts` — fixtures move the
  photo to the observed path.
- `apps/web/src/features/roles/components/review-screen.tsx` — image
  attributes on the header avatar only.
- `apps/web/e2e/sourcing-attributes.live.spec.ts` — the provider-backed local
  proof.
- `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`,
  `docs/INTEGRATION_API_READINESS.md`, `docs/DATABASE_ARCHITECTURE.md`,
  `AGENTS.md`/`README.md` boundary text — documentation.

**Behaviour and boundaries:**

- `normalizeSourcingSearchRow` reads
  `basic_profile.profile_picture_permalink` first and falls back to
  `professional_network.profile_picture_permalink`; both through the existing
  `readUrl` (https only, 2048 characters). A value present under both and
  different is read from `basic_profile`, the documented wire path. Nothing
  else about the snapshot changes: `schemaVersion` stays 4, the key set is the
  same, and no contract or schema-floor change is needed.
- Because `profileJson` gains a non-null value where it was null, the
  `content_checksum` of a re-seen person changes and a new snapshot row is
  written; existing snapshots are untouched (immutability trigger) and
  existing runs keep reading their pinned snapshot.
- The header `AvatarImage` gains `referrerPolicy="no-referrer"` and
  `decoding="async"`, the attributes the Company avatar already uses, so the
  Member's page URL (which carries Role, run and result identifiers) is never
  sent to the image host. `alt=""` stays: the name is the next element and the
  image is decorative for assistive technology.
- The model projections are unchanged and the projection test keeps asserting
  `photoUrl` is excluded; the stored chat preview keeps its four identity
  fields.
- Every Search consumer shares the normalizer, so `preview_people` samples and
  `estimate_checklist` also carry the photo in the Member-facing kept preview
  only if their projection already does; verify that `sourcing-chat-tools.ts`'s
  kept preview (`:817-830`) still stores name, title, company and LinkedIn URL
  and nothing more. Do not widen it in this slice.

**Acceptance criteria:**

- [ ] Normalizer test: a row with the photo under `basic_profile` yields
      `photoUrl` set; a row with it only under `professional_network` still
      yields it; a row with neither yields null; an `http:` or `javascript:`
      value yields null; a value under both reads `basic_profile`.
- [ ] Fixtures carry the photo under `basic_profile` (and, if P0 observes it,
      nowhere else), and `pnpm --filter @provena/application test`,
      `pnpm --filter @provena/integrations test` and the workflows sourcing-run
      provider-free integration check stay green.
- [ ] The browser spec `apps/web/e2e/candidate-review.spec.ts` still proves a
      loading photo renders and a broken one falls back; one of its seeded rows
      is produced through the real normalizer from a `basic_profile`-shaped
      provider row rather than a hand-set `photoUrl`, so the browser lane
      covers the read path.
- [ ] The rendered `<img>` carries `referrerpolicy="no-referrer"`.
- [ ] The provider-backed `sourcing-attributes.live.spec.ts` (run through
      `playwright.live-sourcing.config.ts` against a local workflows app and
      Inngest Dev Server, as T7 and M4 did) records how many kept people on one
      Role carried a photo and that the review card shows one for at least one
      of them. Record the counts in this plan's progress log.
- [ ] `grep` across `apps/workflows/src` and `packages/application/src` shows
      `photoUrl` reaches no `inngest.send`, event schema, logger call or model
      request body.

**Validation:**

- `pnpm --filter @provena/application test -- sourcing-run-normalizer` — the
  read order and the null/invalid cases.
- `pnpm --filter @provena/integrations test -- professional-search` — the wire
  projection is unchanged.
- `pnpm test:integration` (workflows sourcing-run provider-free check) — a
  `basic_profile`-shaped fake row persists `photo_url` on the snapshot and the
  person.
- `pnpm test:e2e -- candidate-review` — card render, fallback and
  `referrerpolicy`.
- `pnpm check` — repository gate.
- `pnpm check:database:core` is not required (no SQL change), but run it if
  the pgTAP seed in `supabase/tests/156_candidate_profile_review.test.sql`
  gains a non-null `photoUrl` case.

**Documentation and observability:**

- `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` Search photo paragraph: keep the
  sentence, now true, and name the fallback order.
- `docs/INTEGRATION_API_READINESS.md`: replace the stale :2224 row ("No image
  field named anywhere in documented Search output") with the observed path
  and the dated entitlement; update the V1-REV-11 card-element row to "Search,
  stored at surface time".
- `docs/DATABASE_ARCHITECTURE.md:480-484`: add `photo_url` to the `people`
  column list (present since `20260830224500`, missing from the doc).
- `AGENTS.md` / `README.md` boundary: one clause in the Sourcing review
  paragraph that the saved profile's provider photo renders on the review card
  and initials stand in when the provider had none.
- No new log field, metric or alert; a null photo is ordinary data, not a
  failure.

**Risk, rollout and rollback:**

- Risk: the provider's permalink host changes or an object is removed; the
  card falls back to initials and nothing else is affected. Risk: a response
  that carries the photo under neither path; the fix is a no-op and P0's
  observation would have shown it.
- Rollout: ordinary web and workflows deploy; no gate, migration or floor
  move. Workers built before and after the change can coexist; the only
  difference is whether new snapshots carry a photo.
- Rollback: revert the commit. Snapshots written with a photo stay valid under
  the unchanged v4 contract and keep rendering.

**Handoff:** the P0 observation (path, host, date) and the live-spec counts in
the progress log.

## 7. Concurrency and conflict map

| Path or resource                                                | Writers/users     | Conflict or side effect                                                                               | Coordination rule                                                         | Owner       |
| --------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------- |
| `packages/application/src/sourcing-run-normalizer.ts`           | P1                | Shared by run, scan, preview and estimate; the people-and-company work (PRO-308 series) also edits it | Rebase on `main` before opening the PR; keep the change to the photo read | Shivam Suri |
| Crust fixtures and testkit fakes                                | P1                | Shared by application, integrations, workflows and browser suites                                     | One PR moves all of them together                                         | Shivam Suri |
| Local Supabase, workflows app, Inngest Dev Server (fixed ports) | P1 live proof     | Same ports as every other local run                                                                   | Serialize with any other local provider-backed run                        | Shivam Suri |
| Crustdata credits                                               | P0, P1 live proof | Paid reads (about 0.03 credits for P0; one scan's credits for the live spec)                          | Owner-run only; record spend in the progress log                          | Shivam Suri |

## 8. Open decisions

| Decision                                            | Options/tradeoff                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Owner       | Needed by    | Status/evidence                                                                               |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------ | --------------------------------------------------------------------------------------------- |
| Authorize P0's bounded probe (about 0.03 credits)   | Run it and record observed evidence, or ship P1 on documented evidence alone.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Shivam Suri | P1 fixtures  | Decided 2026-10-05: run. Section 2.2 records the result; fixtures carry `basic_profile` only. |
| Backfill photos for candidates saved before the fix | (a) None: historical runs keep initials, new scans carry photos; zero cost, matches PRO-269's prospective-only precedent. (b) Owner-run `/person/enrich` for still-open candidacies: 1 credit each, needs a new worker-only write path because snapshots are immutable (a new snapshot row and a `people.photo_url` update), and V1-REV-11 discourages fill calls. Recommendation: (a).                                                                                                                                                                                                        | Shivam Suri | Before P1 PR | Decided 2026-10-05: (a), no backfill.                                                         |
| Self-host image bytes (option E)                    | Only worth it if the provider's permalinks prove unstable, a CSP with a closed `img-src` is adopted, or a data-retention rule requires Provena to control the bytes. It would need a worker Storage credential that does not exist today (an ADR-level boundary change), a generic hardened fetch split out of the JD extractor (ADR 0007 scopes it to one module), a private bucket with Member-scoped RLS, redaction with filtered snapshots, backup classification and an authenticated route like the HeyReach export download. Recommendation: defer; revisit after a month of live data. | Shivam Suri | N/A          | Decided 2026-10-05: deferred; revisit after a month of live data.                             |
| Photos on the results and Members tables            | Small follow-up once the review card proves the source; both tables are text-only today and neither read carries `photoUrl`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Shivam Suri | N/A          | Decided 2026-10-05: separate follow-up, not in P1.                                            |

## 9. Validation evidence

Results below are from the implementing container (Node 24.19.0, pnpm 11.24.0,
no Docker, no local Supabase) on uncommitted changes over `104d721`,
2026-10-05.

| Scope       | Command or evidence                                                                                                                                                                                                                                                                | Result                                                                                                                                                                                                                               | SHA/date                | Owner       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- | ----------- |
| Narrow      | `pnpm --filter @provena/application test` (includes `sourcing-run-normalizer`, `sourcing-profile-projection`, `candidate-review`)                                                                                                                                                  | Pass: 105 files, 3035 tests. The new normalizer cases fail without the fix (4 of the 7 new fail on the old read path).                                                                                                               | `104d721`+wt 2026-10-05 | Shivam Suri |
| Narrow      | `pnpm --filter @provena/integrations test`                                                                                                                                                                                                                                         | Pass: 52 files, 1292 tests (wire projection and alias tests unchanged; the row-shape test now asserts `photoUrl`).                                                                                                                   | `104d721`+wt 2026-10-05 | Shivam Suri |
| Narrow      | `pnpm --filter @provena/testkit test`                                                                                                                                                                                                                                              | Pass: 17 files, 235 tests.                                                                                                                                                                                                           | `104d721`+wt 2026-10-05 | Shivam Suri |
| Narrow      | `pnpm --filter @provena/workflows test`                                                                                                                                                                                                                                            | Pass: 70 files, 785 tests, after `pnpm db:generate` (the generated Prisma client was absent, which made 15 files fail to import until then). Database-backed integration checks are not part of this command.                        | `104d721`+wt 2026-10-05 | Shivam Suri |
| Narrow      | `pnpm --filter @provena/web test` (includes `review-screen.test.tsx`)                                                                                                                                                                                                              | Pass: 179 files, 3233 tests. The new photo case fails when `referrerPolicy`/`decoding` are removed from the avatar. Base UI mounts the `<img>` only after its preload loads, so the test stubs `Image` to load.                      | `104d721`+wt 2026-10-05 | Shivam Suri |
| Narrow      | `tsx --test scripts/local/sourcing-chat-eval-capture.test.ts` (and `pnpm test:scripts`, 1820 tests, 0 failures, inside `pnpm test`)                                                                                                                                                | Pass: 20 tests; the full scripts run passed.                                                                                                                                                                                         | `104d721`+wt 2026-10-05 | Shivam Suri |
| Repository  | `pnpm db:generate:check`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build:test`, `pnpm build:workflows:test`                                                                                                                                                       | Pass. `pnpm lint` first failed on the environment-access rule for `window.Image` in the new web test and passed after switching to `vi.stubGlobal`.                                                                                  | `104d721`+wt 2026-10-05 | Shivam Suri |
| Repository  | `pnpm test` (the test leg of `pnpm check`)                                                                                                                                                                                                                                         | One failure in a full parallel run: `publish-dialog.test.tsx` "caps 501 explicit checkbox events" timed out at 15 s under load, unrelated to this change; that file passes alone (21 of 21) and the standalone web run above passed. | `104d721`+wt 2026-10-05 | Shivam Suri |
| Integration | `pnpm test:integration` (adds the `basic_profile` photo assertion on `app.person_profile_snapshots` and `app.people` in `verify-sourcing-run-integration.ts`)                                                                                                                      | Not run here: no Docker/Supabase in this environment. The edit type-checks and lints.                                                                                                                                                | —                       | Shivam Suri |
| Narrow      | `pnpm test:e2e -- candidate-review` and `sourcing-run` (referrerpolicy assertion; worker-seeded photo through the real normalizer)                                                                                                                                                 | Not run here: no Docker/Supabase in this environment. The edits type-check and lint.                                                                                                                                                 | —                       | Shivam Suri |
| Narrow      | Review pass: `readUrl` now refuses a URL longer than 2048 characters instead of cutting it (a cut link is not the provider's URL); `pnpm --filter @provena/application test`, the web `review-screen` test, `pnpm format:check`, `pnpm lint` and the application typecheck re-run. | Pass: 105 files, 3035 tests; 27 of 27; format, lint and typecheck clean.                                                                                                                                                             | `104d721`+wt 2026-10-05 | Shivam Suri |
| Live        | `sourcing-attributes.live.spec.ts` via `playwright.live-sourcing.config.ts`                                                                                                                                                                                                        | Planned (owner-run, paid provider reads).                                                                                                                                                                                            | —                       | Shivam Suri |
| Remote CI   | CI and Database workflows on the P1 PR                                                                                                                                                                                                                                             | Planned                                                                                                                                                                                                                              | —                       | Shivam Suri |

## 10. Progress log

| Date         | SHA                      | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Next step                                                                                                                              |
| ------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `2026-10-05` | `f8e08483`               | Research: the photo path exists at every layer; the normalizer reads `professional_network` while the request, the alias module, the integration contract and the account's response-field list all place it under `basic_profile`. Free account-metadata read confirmed the entitlement; no paid call made.                                                                                                                                                                                                                   | Owner decides P0 and the backfill question; then P1.                                                                                   |
| `2026-10-05` | `56b0b8f0`               | P0 run (section 2.2): photo under `basic_profile`, Crustdata-hosted S3 host, no expiry, 0.03 credits. Decisions closed on the recommendations: no backfill, self-hosting deferred, tables as a follow-up. P1 branch is `claude/sharp-edison-qwlz0b`.                                                                                                                                                                                                                                                                           | Implement P1.                                                                                                                          |
| `2026-10-05` | `104d721` + working tree | P1 implemented, uncommitted: the normalizer reads `basic_profile.profile_picture_permalink` first and `professional_network` as a fallback; fixtures, fakes and the browser worker fixture moved to `basic_profile`; the review avatar gained `referrerPolicy="no-referrer"` and `decoding="async"`; the contract, readiness, database and boundary docs updated. Unit, component, lint, type and build gates pass (section 9). Integration, browser and live proofs are not run here: no Docker/Supabase in this environment. | Run `pnpm test:integration` and `pnpm test:e2e` on a Docker-capable runtime, then the owner-run live spec; open the PR against `main`. |

## 11. Completion and archive

- [ ] Outcome and acceptance criteria are evidenced.
- [ ] P1 targets `main` and CI and Database are green.
- [ ] Documentation rows named in P1 are updated.
- [ ] Open decisions are closed or tracked in Linear.
- [ ] Plan status is `Done`.
