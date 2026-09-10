# A5 selected-account observations

Status: **partial account evidence; activation blocked**. Source and synthetic acceptance do not establish live ranking quality or URL lookup bounds.

## Free account observation

On 2026-09-10 at 02:18:40 UTC, the reviewed shared Crust capability adapter made exactly two documented free requests (permissions and credits) using this checkout’s workflows-selected credential. The operator harness read only the named credential from the regular private workflows file, respecting explicit process configuration. No credential, raw response, private request ID or profile was emitted. The A15 probe code was uncommitted at observation time; the subsequently committed implementation is `f45fe9bd8dd42adbaf948179f6b508050bac5106` in [PR #377](https://github.com/provena-eng/provena-os/pull/377). That later source identity is separate from this observation timestamp and does not retroactively make the probe a committed-source execution.

API version: `2025-11-01`. Balance: known; amount withheld. Token-wide RPM: not reported. Planning MCP account association: unproved. HTTP status: 200 for both requests. Usage headers: not reported; do not treat missing usage metadata as a measured zero. No paid endpoint, Search, import lookup, model, hosted database or outreach operation was invoked.

| Capability        | Endpoint access | Effective RPM | Fields enabled / disabled / unknown |
| ----------------- | --------------- | ------------: | ----------------------------------: |
| search            | granted         |            30 |                           9 / 8 / 3 |
| profileEnrich     | granted         |            15 |                          19 / 1 / 0 |
| contactEnrichment | denied          |   unavailable |                          0 / 3 / 17 |

The field counts describe the parser’s closed professional/contact field inventory, not all possible provider fields. Search and Profile grants do not authorize Contact Enrichment. The disabled/unknown professional fields must remain unavailable evidence; the canary must not reconstruct them. This observation is dated evidence, not a reusable live admission proof: hosted workers must refresh the persisted account proof through their ordinary lease and pacing controls.

## Remaining acceptance

- Establish account isolation before Search/import execution: token-wide RPM is unreported, other consumers are not excluded, and the manual harness does not acquire the production database gate. An isolation flag is an assertion requiring evidence, not evidence itself.
- Execute the reviewed bounded Search and synthetic scoring canaries once their source/account prerequisites hold; verify semantic aggregates and measured billing/model usage. Applicable authorization already provided remains valid.
- Obtain a provider-enforced total-match/request-cost bound for URL enrichment. Input URL count alone is insufficient.
- Complete a separately authorized sparse-profile usefulness review with an operator; an HTTP success cannot establish ranking quality.
- Verify the target environment’s actual Inngest plan/registration allowance and reviewed prompt/capability activation order.
- Keep source prerequisites and rollback checks in the canary packet open until tested. No hosted activation has occurred.

The complete [canary and activation packet](canary-and-activation.md) and [source-stack audit](evidence/a5-15/pr-stack-audit.md) are reviewable. No execution flags from that packet have been run.
