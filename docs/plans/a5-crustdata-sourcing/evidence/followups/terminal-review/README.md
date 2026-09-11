# Terminal Run feedback-review wording

These desktop and mobile panel captures use synthetic fixtures from
`apps/web/e2e/sourcing-run.spec.ts`. The changed-feedback scenario passed with
explicit acceptance before its second Run. Captures were reviewed on 2026-09-10.

The before state says “latest completed Run”; the after state says “latest
finished Run.” The accompanying readiness copy still requires a recorded
completion. Screenshots show the wording and layout; the pgTAP regressions
verify failed and cancelled terminal history, exact completion and acceptance.

| Viewport | Before                       | After                      |
| -------- | ---------------------------- | -------------------------- |
| Desktop  | [Before](before-desktop.png) | [After](after-desktop.png) |
| Mobile   | [Before](before-mobile.png)  | [After](after-mobile.png)  |

All identities and content are synthetic. Fixture timestamps differ between
captures. No real profiles, browser storage or provider responses are included.
Temporary capture instrumentation was restored after the tests.
