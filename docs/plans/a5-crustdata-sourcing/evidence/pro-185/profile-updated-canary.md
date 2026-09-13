# `metadata.updated_at` meaning canary (PRO-185, 2026-09-12)

Aggregate-only record. It holds no names, LinkedIn URLs, company names, provider
identifiers or request IDs. The canary answered Phase 2 defect 5 in
[the PRO-182 acceptance note](../pro-182/phase-2-string-ai-acceptance.md):
`profile_updated_within_30d` was met for all 99 results of Run `bd517813-…`.

## Stored Run evidence (read-only, main checkout database)

- 99 of 99 snapshots carry `profileUpdatedAt`, normalized from Search
  `metadata.updated_at`. Every value falls between 2026-09-09 and 2026-09-11,
  and every snapshot was observed on 2026-09-12.
- 0 of 99 have any employment start or end date in the 90 days before the Run.

## Provider documentation

- The Person Search reference lists `metadata.updated_at` as "Last profile
  update timestamp" (filterable and sortable). It also lists
  `basic_profile.last_updated` as filterable only, and
  `metadata.last_scraped_source` as "Last profile refresh source".
- The Person Enrich reference calls its top-level `updated_at` the "timestamp of
  the most recent profile refresh". `/person/enrich` serves the cached dataset,
  so the value is the time that cached record was last refreshed.

## Live canary

Command: `scripts/providers/a5-profile-updated-canary.ts`. Preview first, then
one `--execute` with source checksum `bc49d56c…` and request checksum
`25c92ecc…`. The journal is under `<git-common-dir>/provena-a5-canaries/`.
Only Prettier reformatting touched the canary source after that run, so a new
preview reports a different source checksum for the same requests.

The canary made two `/person/search` calls on API `2025-11-01`. Both used the
current title `Software Engineer`, fields `metadata.updated_at` and employment
current/past, and `limit: 3`. One sorted by `metadata.updated_at` ascending,
the other descending.

| Order      | Returned | Billed (milli-credits) | `updated_at` range       | Rows with an employment change within 30 days before `updated_at` | Smallest gap from latest employment change to `updated_at` |
| ---------- | -------- | ---------------------- | ------------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------- |
| ascending  | 3        | 90 (reconciled)        | 2025-02-07 to 2025-02-09 | 0                                                                 | 2,594 days                                                 |
| descending | 3        | 90 (reconciled)        | 2026-09-12 to 2026-09-12 | 0                                                                 | 42 days                                                    |

Both answers were ordered as requested. Credits went from 314.36 before to
314.18 after: 0.18 credits in total. Balances were read through the free
account endpoints.

## Assessment

`metadata.updated_at` is the provider's refresh time for its cached record, not
evidence of the person's own activity:

- The values cluster in batches. The oldest three values span three days about
  nineteen months ago. The newest three share the observation day, and the
  Run's 99 share a three-day window.
- None of those batch dates sits near an employment change.
- The documentation describes the Enrich counterpart as a refresh timestamp.

The canary's machine indication was `person_activity_not_excluded`, only
because its heuristic expected the oldest value to be recent. The operator
assessment above reads the batch clustering and the documentation together.

No returned field was proven to be a genuine activity signal:
`basic_profile.last_updated` is documented as filterable only.
`profile_updated_within_30d` therefore measures crawl recency. Signal policy
`candidate-signals-2026-09-12-v2` retires it with weight 0; see
[the activation notes](../../canary-and-activation.md#pro-185-profile-updated-recency).
