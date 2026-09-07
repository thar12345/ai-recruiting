# Crustdata evidence for A5

Observed on **2026-09-07**, against repository `15152c5d6797e972de5e3e0d079eb39c8793f9a0`. This is dated provider research, not a permanent guarantee or proof that the local workflows credential belongs to the same account.

## What was actually inspected

The connected Crustdata MCP was available. Planning used `list_tools`, `get_schema`, free `/account/endpoints` reads for `/person/search` and `/person/enrich`, `describe_scope({ dataset: "person" })`, and a free documentation search. Official Crustdata documentation was cross-checked. No people were searched, no profiles or contacts were enriched, no scoring model was invoked and no credential value was read. MCP metadata reported **350 credits**, initially cached approximately six minutes earlier; this is not a live balance commitment for implementation.

MCP code mode is a discovery tool for developers. Production should call the reviewed REST adapter through an application port, using the existing workflows-only key, not execute arbitrary MCP-generated JavaScript or acquire a dependency on the developer's MCP session.

The A5-01 inert CLI attempted only its free discovery phase at
`2026-09-07T23:08:00Z`. The reviewed workflows configuration loader returned
`provider_not_configured`; no HTTP request or paid endpoint was reached, and no
credential value was printed. Search/Profile grants and rates for the
workflows-selected account therefore remain unavailable evidence. This does not
invalidate the separate dated MCP observation below, but it cannot be used as a
substitute for it.

## Confirmed API shape

| Capability              | Evidence and consequence                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Indexed search          | `POST https://api.crustdata.com/person/search`; Bearer auth and `x-api-version: 2025-11-01`. Request has structured `filters`, optional `fields`, `sorts`, `limit`, cursor and bounded exclusions. Response has `profiles`, `total_count`, `next_cursor`. Use indexed structured search for A5. [Introduction](https://docs.crustdata.com/person-docs/search/introduction) |
| Search bound            | Documented page limit is 1–1000; therefore A5's complete 100–500 batch fits in one bounded request. Use stable ID sorting and retain response cursor, but do not silently buy further pages. [REST reference](https://docs.crustdata.com/api-reference/person-apis/search-people-using-filters-and-sorting)                                                                |
| Search cost             | Documentation quotes 0.03 credits per returned result: 100/300/500 results estimate 3/9/15 credits before any additional requests. Track actual response billing separately. [Pricing](https://docs.crustdata.com/general/pricing)                                                                                                                                         |
| Profile lookup          | `POST /person/enrich` uses profile URLs, explicit projected fields, and an array envelope with `match_status` and potentially multiple `matches`. It is not Search's response shape. `redacted` is distinct from `not_found`. [Enrich reference](https://docs.crustdata.com/person-docs/enrichment/reference)                                                              |
| Canonical filter values | Free `POST /person/search/autocomplete`; suggestions carry exact indexed values, bounded to 100, with an incomplete target allowlist and no cursor. A differing suggestion is not permission to change an approved literal. [Autocomplete](https://docs.crustdata.com/person-docs/autocomplete/introduction)                                                               |
| Permissions             | Free `GET /account/endpoints` reports endpoint access, returned-field grants, effective endpoint RPM and nullable aggregate token RPM. It does not provide an arbitrary filter-field grant oracle. [Permissions](https://docs.crustdata.com/general/permissions)                                                                                                           |
| HTTP handling           | Preserve controlled auth/entitlement/credits/rate failures, billing receipts and provider request identity privately. Respect rate reset information; do not let transport retry authorize another paid call. [Best practices](https://docs.crustdata.com/openapi-specs/2025-11-01/best-practices), [rate limits](https://docs.crustdata.com/general/rate-limits)          |

The public docs and MCP schemas have small inconsistencies: preview is described as a premium search feature, schema summaries omit some full gated-field lists, and defaults may differ by account. A5 must use explicitly selected fields, the full account response and actual tested REST semantics. A `preview: true` flag is not proof of a free or entitled search. Batch endpoints are withheld on the observed account; none is needed for a 500-result A5 batch.

## Selected MCP account evidence

The free endpoint reads reported API version `2025-11-01`, **Search enabled at 30 RPM**, **Profile Enrich enabled at 15 RPM**, and `token_limit_rpm: null`. Null means no reported aggregate token ceiling, not zero RPM. B's contact endpoint has its own pacing. Preserve separate endpoint pacing and the same account-wide revocation/credit/billing protections.

| Professional evidence                                          | Search on this account                              | Profile Enrich on this account | A5 behavior                                                                                             |
| -------------------------------------------------------------- | --------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Provider person ID, full display name, headline, current title | Enabled                                             | Enabled                        | Canonical ID/identity and profile projection                                                            |
| LinkedIn profile URL                                           | Enabled                                             | Enabled                        | Identifier and safe outbound link; not a valid Search filter for URL lookup                             |
| Current/past company, title, dates, headcount/industry fields  | Enabled                                             | Enabled                        | Preserve actual employment entries; current employer statistics are not historical company size/funding |
| Current **and past** role descriptions                         | **Disabled**                                        | Enabled                        | Scorer marks absence as unavailable, never infers achievements; no blanket enrich to compensate         |
| Profile summary/About                                          | **Disabled**                                        | Enabled                        | Unknown in a normal search snapshot                                                                     |
| Skills                                                         | **Disabled / not a promised search response field** | Enabled                        | A searchable skills predicate is not a returned skills list                                             |
| First/last name separately                                     | **Disabled**                                        | Enabled                        | Keep full name; nullable component names, no naive space splitting                                      |
| Honors                                                         | **Disabled**                                        | Enabled                        | A6/import lookup evidence only when requested and bounded                                               |
| Certifications                                                 | **Disabled**                                        | **Disabled**                   | Explicit unavailable field, not a claim the person has none                                             |
| Total years-of-experience fields                               | **Disabled**                                        | Several totals disabled        | Use actual dates when evidence supports calculations; do not invent career totals                       |
| Education school, degree, dates                                | Enabled                                             | Enabled                        | Partial education is valid                                                                              |
| Education field of study                                       | **Disabled**                                        | Enabled                        | Missing is unknown                                                                                      |
| Profile photo permalink                                        | Enabled                                             | Enabled                        | Nullable, safe URL; initials when absent; no extra call to fill all photos                              |

This is a response entitlement table. It must not be used to delete otherwise valid Strategy filters. For example, a description predicate may be searchable even when the matched description is withheld from the response. A search match supplies selection provenance; it does not permit the scoring agent to quote unseen text.

`describe_scope` returned `{ dataset: "person", permittedFields: null, note: "cached" }`. That is not affirmative evidence for individual filter grants, and this helper has no public REST endpoint. A5-01 must reconcile A4's strict preflight language with actual obtainable evidence instead of requiring a nonexistent production API or interpreting null as universal authorization.

If richer descriptions/certifications are required from Search rather than the explicit A6/import paths, this is an account-entitlement discussion. It cannot be solved by changing field spelling or adding fields to a broad group. The provider's [account enablement contact](https://meetings-na2.hubspot.com/chris-pisarski/web-demo-request) is the route for that change. A5 remains usable on sparse data with visible evidence coverage; calibration must establish whether the resulting ranking is useful before production acceptance.

## Strategy compatibility findings

The checked mapping in `packages/contracts/src/strategy-crustdata.ts` is already dated September 3 and targets these current API paths. Reuse it, including its existing golden vectors. The gaps are execution, capability checks, and a semantic audit, not a wholesale migration from legacy REST paths.

- `current_title`, `past_title`, and `any_title` have different employment scope. Same-job predicates must match one employment entry. Two separate historical experiences require a different existential operation; A4 V1 intentionally does not support arbitrary cross-entry `all_of`. Do not introduce it merely because Crust now supports it.
- `current_role_description` needs a correlation audit alongside title/company. Its absence from the employment classification must not make a document conjunction accidentally change a reviewed meaning.
- A4's current-role tenure maps calendar months to `current.start_date` using a frozen UTC date. Preserve that. Provider `years_at_company_raw` is floored role tenure and resets on promotion; it is not a substitute for exact month boundaries.
- Preserve person location versus employer HQ, exact city versus radius, and current company statistics versus employer-at-the-time claims.
- Filter aliases and response names differ: a company filter ID can return as `crustdata_company_id`; a domain filter can return as `company_website`. Normalize from the response schema, not a guessed mirror of query paths.
- Text matching operators and negative predicates have provider semantics; use the existing allowlist and conformance fixtures, not arbitrary regex escaping, SQL operators, or a generic boolean flattener.
- Every hard constraint remains outside alternative positive routes as A4 specifies. A generated broad OR route cannot escape a firm exclusion.

These points are grounded in the [search reference](https://docs.crustdata.com/person-docs/search/reference), [REST schema](https://docs.crustdata.com/api-reference/person-apis/search-people-using-filters-and-sorting), current MCP schema, and the checked A4 contract. A5-01 captures narrow sanitized observations for any unclear operator; a success status alone does not prove set semantics.

## Evidence still required during implementation

1. Configure and reverify the **workflows-selected key**, without printing it:
   the A5-01 free probe returned `provider_not_configured`. Endpoint
   version/access, exact response projection and RPM remain unknown. Do not
   assume the MCP connection uses the absent runtime credential.
2. Exercise the compiler's representative title/tenure/location/OR/hard-exclusion request with a bounded real canary. Inspect predicate meaning, not only nonzero counts.
3. Verify repeated-run exclusion behavior, response count/cost bound and whether the provider can return fewer than requested despite a cursor. A5 intentionally treats a returned batch as final rather than secretly spending to replace exclusions.
4. Establish whether a URL profile lookup has a hard request-side total-match/credit cap. The existing contact probe already documents ambiguity around multiple matches. No paid import lookup is released on the assumption “one input URL means one billable record.” A bare LinkedIn URL cannot use Search as a fallback. Additional supplied name/company/professional evidence can support a visibly limited lookup, or a trusted existing provider ID can support exact-ID Search; neither proves full URL enrichment. A5-11/15 remain blocked for the required URL-lookup behavior until a real provider bound or suitable documented free-preview contract is established.
5. Verify scorer quality using sparse search-level evidence and actual denied fields. A correct parser and a 200 response do not prove useful recruitment ranking.
6. Capture cost/usage headers and unknown outcomes through the exact production adapter. Sanitized artifacts include shape, field-presence booleans, aggregate quality measures and synthetic replacements only.
