# A5-13 validation and visual evidence

Validated implementation source: `57bd79f84b4a6b688b458b604f892759919b9b4f`,
stacked in [PR #367](https://github.com/provena-eng/provena-os/pull/367) on
`codex/a5-12-expansion`. This evidence-only follow-up does not change runtime code.

## Executed checks

- [CI run 34423862961](https://github.com/provena-eng/provena-os/actions/runs/34423862961)
  passed at that source head: release build, dependency audit, `pnpm check` and
  `pnpm test:e2e`.
- [Database run 34423862960](https://github.com/provena-eng/provena-os/actions/runs/34423862960)
  passed at the same source head: clean setup, runtime health, Auth/worker checks,
  `pnpm db:test` (72 files / 2,898 assertions), Strategy and Sourcing Run
  concurrency, drift, workflow runtime and isolated backup recovery.
- Local `pnpm test:e2e` passed all 166 production, one development and 12
  publish-harness tests. Both `sourcing-run.spec.ts` cases, “accepts a grounded
  no_change feedback review before a second Crust Run” and the corresponding
  “changed” case, passed through explicit acceptance and repeat request.
- Local `pnpm check:foundation` reached the repository checks after passing
  clean database, Auth, worker, prompt, Strategy concurrency and drift checks.
  It stopped at the pre-existing Google OAuth section in the user-maintained
  `skip-worktree` Supabase config. That config was preserved; the exact-source
  CI checkout passed its unmodified repository checks.

The first Database run failed because its historical concurrency fixture inserted
an accepted review without A5-13's required completion/action/proposal lineage.
The validated source records the explicit synthetic completion and uses protected
request/accept commands; its missing-completion regression passes in the 2,898
assertions above. The original failed run remains visible as
[34422823559](https://github.com/provena-eng/provena-os/actions/runs/34422823559).

## Screenshots

These local Chromium screenshots were captured by the passing changed-review case
at the validated source. They show the synthetic pending proposal before explicit
acceptance, including readable Criteria changes and its Feedback citation. They
contain no live candidate or provider data. The mobile image is 390 pixels wide;
the review content and controls remain contained.

![Desktop feedback review](./feedback-review-desktop.png)

![Mobile feedback review](./feedback-review-mobile.png)

| File                          | SHA-256                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| `feedback-review-desktop.png` | `a1dea28f80d3a5502334e2fc993c050f63b52df2281341a70baa9f3512be3c21` |
| `feedback-review-mobile.png`  | `2e6cf4230f853f319e26b762818c7e994ab74c9cbbffb8fa6fefe88173a92e29` |

## Boundary

The feedback prompt and workflows-only gate remain inactive/default-off. No
provider was called or hosted configuration activated. Proposal rate-card
reservation and unknown-cost accounting remain A5-15 work. Whole-workflow
expansion/import/feedback continuation and the durable 300/200 restart are A5-14
acceptance; this evidence does not substitute for them.
