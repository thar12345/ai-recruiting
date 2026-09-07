# Crust probe fixture convention

No live observation has been captured by CE-12. Adjacent contact and account
fixtures are synthetic. Passing injected tests does not prove account access,
pricing, verification freshness or permission to reuse personal data.

The manual `scripts/providers/crustdata-probe.ts` tool writes here only when an
operator explicitly selects a valid new fixture name in an authorized paid
probe. This revision keeps that mode unavailable: public pricing is per matched
person, the response can contain multiple matches, and no reviewed request-side
ceiling establishes the signed total bound of two credits. A credit balance,
retrospective charge header or confirmation phrase cannot establish that bound.
The free discovery mode is separate; neither mode was run for this ticket.

A generated JSON file is a `schemaVersion: 1`, `kind: sanitized_projection`
artifact. It preserves validated match counts, confidence, known status tokens
and missing status fields. URLs and personal addresses are replaced with a fixed
synthetic profile and unique `example.test` addresses. Unknown statuses become
`probe_redacted_unrecognized`; business entries become null placeholders. Other
fields, arbitrary keys, request IDs and header values are omitted. This is a
schema projection, not a lossless provider response and not proof of deliverability.
Do not manually paste raw provider output here. The tool creates a new file with
exclusive creation and restrictive permissions, never overwriting an earlier one.

Before accepting a future observation, record its date, account/environment alias
and reviewed authorization outside the fixture, then link the sanitized artifact
from the shared external evidence dossier. Keep these facts separately open:

- Endpoint plus explicit personal-email and per-address status grants.
- Requested/returned URL association and canonicalization behavior.
- Personal-email response shape, confidence and status meanings.
- Pre-dispatch total-price bound, actual billed credits and rate/reset semantics.
- Verification freshness/TTL and licence scope for cross-Company reuse.
- An explicitly authorized end-to-end batch after CE-11.

A timeout or lost paid response is possible spend. Never repeat it automatically;
a future attempt requires separate authorization and a newly reviewed spend bound.
See [CE-12](../../../../../../docs/plans/contact-enrichment/plan.md#ce-12--reviewed-bounded-probe-and-external-proof-dossier)
and the shared [operator inputs](../../../../../../docs/plans/outreach/operator-inputs.md).

Pricing reference: [Crust Data pricing](https://docs.crustdata.com/general/pricing),
checked 2026-09-06. Public documentation is evidence to review, not proof of this
account's enabled capabilities or a currently enforceable total-price ceiling.
