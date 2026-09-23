# PRO-266 visual evidence

Captured on September 21, 2026 from the production Playwright configuration,
using the persisted synthetic fixture in
[`sourcing-run.spec.ts`](../../../apps/web/e2e/sourcing-run.spec.ts).
The focused Sourcing and Settings run passed all 15 tests. These images contain
synthetic people and Companies only.

- [Before approval](candidate-review-before.png): the saved profile offers
  Approve and shows two pending results.
- [After approval and reload](candidate-review-after.png): the same saved
  profile shows its persisted decision, one approved result and one pending
  result; Approve is absent.
- [Saved profile at 320px](candidate-review-after-320.png): no horizontal
  overflow; the browser accessibility check passed.
- [The actual Ready selector](candidate-review-ready-selector.png): Outreach's
  protected Publish dialog includes the approved candidate and excludes the
  still-pending candidate. The test opens the ordinary sequence and review gates
  but does not confirm Publish or call a provider.

The same test also approves the final pending result and reloads it, verifies
that its saved profile remains visible without a synthetic pending position,
and compares database footprints to prove no campaign membership or enrichment
outbox event was created by either approval.
