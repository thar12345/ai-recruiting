# Members ordering before pagination

**Implementation clarification, 2026-09-07.** This preserves signed Publish D16
and screens section D. Publish remains the sole creator of the protected base
reader; later migrations extend that same reader with facts they introduce.
No migration, compatibility-floor position, product rank or separate reader is added.

The database orders the complete matching population before OFFSET/LIMIT. The
shared read-only snapshot and protected actor/Role/Company checks remain intact.
Sorting fifty returned rows cannot implement global severity/name ordering.
Loading every Member into the application on each refresh is not the pagination
contract either.

| Owner           | Required change to `private.load_campaign_members`                                                                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PUB-03 / M2     | Create the five-argument base reader. Order by batch confirmation/id descending, honest persisted base severity, deterministic normalized name and membership id before pagination. Unknown future refinements remain unavailable.                                                                            |
| PUB-07 / M6     | Replace the existing base reader to populate its already-declared `exported_at` from committed, same-Role export rows. Distinguish LinkedIn-only awaiting export from exported rows within their block. Use EXISTS or one-row aggregates; repeated exports must not duplicate members or counts.              |
| CE-07 / M7      | Replace the composed reader to rank factual current-generation enrichment failures ahead of ordinary pending work, using the exact membership failure predicate the Enrichment facet uses. Age, historic failed attempts and a batch halt alone cannot invent a failure. Retain M6 export facts and ordering. |
| SND-16 / M13    | Preserve the composed reader and test it against the canonical current/successor enrollment projection. Replace its text only if a Sending-owned fact requires a base-rank correction. Do not invent new replied, paused or health subranks.                                                                  |
| PUB-09 / PUB-11 | Bind facets and render the protected order; never re-sort a paginated subset or assemble separate snapshots.                                                                                                                                                                                                  |

The final coarse order inside a batch is blocked, failed, pending, LinkedIn-only,
queued, eligible, enrolled, completed; LinkedIn-only awaiting export precedes
exported entries. Queued versus eligible depends on the stored campaign lifecycle
and eligible membership, without querying future Sending tables. Members with the
same rank use a deterministic name/id tie-break. No later owner changes the
five-argument signature, return shape, grants, active-pair/scope checks, read-only
compatibility or summary-on-empty-page behavior.

Every replacement retains the earlier SQL regressions. Add mixed same-batch
populations crossing multiple fifty-row boundaries, newest-batch grouping and
stable ties, repeated-export deduplication, current-versus-historical failure
cases, empty out-of-range totals and same-snapshot concurrent-change coverage.
M6/M7/M13 owners test both correct projection and server-side ordering before
handing the result to PUB-09/PUB-11. This clarification closes a missing
implementation detail; it does not treat an unavailable facet as successful.
