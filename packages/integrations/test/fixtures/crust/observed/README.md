# Crust probe observed fixtures

`2026-09-10-contact-enrich.json` is the closed, sanitized projection from one
operator-authorized `POST /person/contact/enrich` against a profile owned by the
operator. The call returned HTTP 200, one exact match with confidence `1`, and
one personal-email entry whose status was `deliverable`. The requested projection
returned no business-email or phone arrays. The response reported two credits
used, rate limit `15`, remaining `14`, reset `60` seconds, and a request-ID header.
The request-ID value, raw headers, provider person identifier, identity, profile
URL and address were not retained here.

The checked JSON uses only the fixed synthetic profile URL, unique `example.test`
address and allowlisted response-header names produced by the reviewed
safe-projection contract. Header values and request identifiers are absent. It is
a schema projection, not a lossless response, reusable contact record, freshness
claim, cohort-quality result, or authorization for another paid request.

The manual `scripts/providers/crustdata-probe.ts` tool writes here only when an
operator explicitly selects a valid new fixture name in an authorized paid
probe. Checked default composition keeps that mode unavailable: public pricing
is per matched person, the response can contain multiple matches, and no durable
request-side ceiling establishes the signed total bound of two credits. A credit
balance, retrospective charge header, prior observation or confirmation phrase
cannot establish that bound. The 2026-09-10 call used a separately reviewed,
single-use authorization and is not repeatable authority.

A generated JSON file is a `schemaVersion: 1`, `kind: sanitized_projection`
artifact. It preserves validated match counts, confidence, known status tokens
and missing status fields. URLs and personal addresses are replaced with a fixed
synthetic profile and unique `example.test` addresses. Unknown statuses become
`probe_redacted_unrecognized`; business entries become null placeholders. Other
fields, arbitrary keys, request IDs and header values are omitted. This is a
schema projection, not a lossless provider response and not proof that an address
remains deliverable. Do not manually paste raw provider output here. The tool
creates a new file with exclusive creation and restrictive permissions, never
overwriting an earlier one.

For the 2026-09-10 observation:

- Endpoint plus explicit personal-email and per-address status grants were
  observed for the selected account.
- Exact requested/returned URL association was observed for one canonical URL;
  normalization variants remain untested.
- The personal-email response shape, confidence and `deliverable` status token
  were observed once; other documented statuses remain unobserved.
- Actual billed credits and rate/reset headers were observed once; a durable
  pre-dispatch total-price bound remains open.
- Verification freshness/TTL and licence scope for cross-Company reuse remain
  open.
- An explicitly authorized end-to-end batch after CE-11 remains separate.

A timeout or lost paid response is possible spend. Never repeat it automatically;
a future attempt requires separate authorization and a newly reviewed spend bound.
See [CE-12](../../../../../../docs/plans/contact-enrichment/plan.md#ce-12--reviewed-bounded-probe-and-external-proof-dossier)
and the shared [operator inputs](../../../../../../docs/plans/outreach/operator-inputs.md).

Pricing reference: [Crust Data pricing](https://docs.crustdata.com/general/pricing),
checked 2026-09-06. Public documentation and one successful observation do not
establish a currently enforceable total-price ceiling.
