# A5-19 evidence

- `company-events-desktop.png`, `company-events-mobile.png`: Settings → Company
  events, captured by the browser test with synthetic data.
- `live-shapes.json`: redacted shape-level evidence from the bounded
  `scripts/providers/a5-company-canary.ts` runs on 2026-09-11 against the
  workflows-selected Crust account (PRO-175). It records company endpoint
  grants, rates and prices, the Company Identify, Company Search and Company
  Enrich response shapes, billing reconciliation, section sizes and the
  in-memory growth-unit cross-check.

The canary kept raw responses in memory only. The JSON holds key paths with
JSON kinds, magnitude buckets and closed enum tokens; it has no company names,
domains, provider company IDs, URLs, request IDs, balances or bodies. Each
report's `sourceSha` and `requestChecksum` identify the exact reviewed source
and request, and the durable journal entries under
`<git-common-dir>/provena-a5-canaries/` retain the same aggregates. The
`enrichHiringCompany` run used the adapter before its live-shape fix; the
`enrichAcquiredCompany` run used the fixed adapter.
