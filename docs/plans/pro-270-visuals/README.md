# PRO-270 visual evidence

These screenshots use synthetic local data and come from the focused,
provider-free production Playwright acceptance case in
`apps/web/e2e/sourcing-run.spec.ts`.

- `review-publication-handoff.png`: completed pending-review pass with the
  explicit Role-wide Outreach handoff and the run-scoped Ready count.
- `review-publication-handoff-320.png`: the same handoff at a 320 px viewport,
  including the wrapped controls and no horizontal overflow.
- `review-publication-selection.png`: the Outreach Ready selector with one of
  two approved candidates explicitly selected before publication.

No before-change screenshot was captured. Database assertions in the same test
cover cancellation, exact-key replay, subset-only publication, immutable
batch/membership/transition lineage, the IDs-only enrichment event, and the
absence of sending effects.
