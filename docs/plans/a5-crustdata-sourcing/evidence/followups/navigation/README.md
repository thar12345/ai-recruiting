# Sourcing navigation links

These desktop and mobile review-header captures use synthetic fixtures from
`apps/web/e2e/sourcing-run.spec.ts`. The activation/reload and changed-feedback
scenarios passed. Captures were reviewed on 2026-09-10.

The before and after states retain the existing presentation. The navigation
now renders as semantic Next links with the existing button styles. These crops
show the review header; component regressions cover result/review pagination,
missing-selection recovery and Run-history link roles, destinations and absence
of button-semantics console errors.

| Viewport | Before                       | After                      |
| -------- | ---------------------------- | -------------------------- |
| Desktop  | [Before](before-desktop.png) | [After](after-desktop.png) |
| Mobile   | [Before](before-mobile.png)  | [After](after-mobile.png)  |

All identities and content are synthetic. Fixture identifiers differ between
captures. No real profiles, browser storage or provider responses are included.
Temporary capture instrumentation was restored after the tests.
