# Crust contact fixtures

The base fixtures are **documented and synthetic**, checked against the public
[contact enrichment example](https://docs.crustdata.com/person-docs/contact/enrich),
[response reference](https://docs.crustdata.com/person-docs/enrichment/reference),
and [rate/error reference](https://docs.crustdata.com/openapi-specs/2025-11-01/best-practices)
on 2026-09-06. Names, profile URLs and addresses are synthetic. They are not
captured provider responses. The `observed/` directory separately contains a
closed, sanitized projection from the one operator-authorized contact call made
on 2026-09-10. It proves only the facts named in that directory's README; all
identity, URL and address values in Git are fixed synthetic replacements.

The successful envelope retains representative unrequested fields deliberately:
the adapter must drop them. Tests derive empty, uncertain, malformed and hostile
variants from this shape. Optional `match_status` is absent in the documented
contact example; when supplied, the adapter checks its closed vocabulary and
consistency. Unknown optional person fields may be ignored; required identity,
personal-array shape and bounds may not.

Response association uses the repository's shared LinkedIn normalizer. Only
equivalent profile URLs match; an unrelated profile, wrong match type, extra
input envelope or malformed match fails the entire response. Unknown address
status values are counted and replaced with `unrecognized`.

Cost comes only from a finite nonnegative `x-credits-used` header, never a guessed
per-person charge. `x-ratelimit-reset` is a duration in seconds; at most one day
is accepted, then converted to milliseconds once with 0–250 ms positive jitter.
An epoch-like/invalid value remains unknown; the durable caller must not treat
missing cooldown evidence as permission to bypass its gate. Only a safe
`x-request-id` token is retained; absent or alternate undocumented headers stay
unknown. Dated observed evidence records safe header names and normalized numeric
facts separately. It never stores a request identifier or arbitrary header value.

No fixture, test or factory calls a real endpoint. Reading the observed projection
does not authorize another call. No production composition selects this adapter
in CE-01. CE-12 owns the separately authorized live proof.
The network-free testkit fake shares the adapter's pure public
`outreach/crust/contract` parser and response byte limit. Plain Node can import
and exercise it; the actual transport remains behind its `server-only` entry.
