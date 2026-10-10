# Provider effects

Use this when a provider call can contact a person, spend money or write to the provider. The rule from `packages/application/src/provider-effects.ts`: claim the effect, call the provider outside every transaction, and reconcile before anything is attempted twice.

No Provena provider documents an idempotency key. If a request is accepted and the answer is lost, only a durable claim and a reconcile step stop a second contact.

## Contents

- Sequence
- Fingerprint and keys
- Claim outcomes
- The perform result
- Reconcile
- expired_claim
- fingerprint_conflict
- After the executor returns
- Tests

## Sequence

1. A command commits the durable intent first: an outbox row or a send row. Its intent columns are immutable.
2. A worker loads the intent and calls `executeProviderEffect` (`packages/application/src/provider-effects.ts`).
3. The executor claims the effect through `ProviderIdempotencyPort.claim`. The claim is its own short database call.
4. `perform` calls the provider. No transaction is open and none is passed in.
5. The executor writes `complete`, `fail`, `release` or `markAmbiguous` from the result.

The real call site to copy is `sendTriageReply` in `packages/application/src/triage/reply-send.ts`. The store is `packages/database/src/provider-effect-repository.ts`; the worker wires it with `providerIdempotencyFor(database)` in `apps/workflows/src/app/api/inngest/route.ts`.

## Fingerprint and keys

`ProviderEffectFingerprint` has three fields (`packages/domain/src/provider-effect.ts`):

- `effectName`: matches `^[a-z][a-z0-9_]{2,47}$`. It names the effect in `app.idempotency_records`. Renaming it orphans every claim already recorded, so treat it as permanent. Example: `triageReplyProviderEffectName` in `packages/application/src/triage/ports.ts`.
- `subjectId`: any RFC 4122 UUID of the durable thing the effect is about. Use an outbox event id, a send id, or `deriveEffectSubject(provenaEffectSubjectNamespace, parts)` when no row exists alone. Never change the namespace.
- `provider`: a member of `OutreachProvider` (`crust`, `heyreach`, `instantly`, `slack`). A new provider means adding it to that union in `packages/domain/src/provider-effect.ts`. The SQL accepts any scope matching `^provider_effect:[a-z]+$` (`supabase/migrations/20260903022653_provider_effect_store.sql`), so no migration is needed for the name alone.

`deriveProviderEffectIdentity` produces:

- `idempotencyKey` and `requestFingerprint`: `v1|<effectName>|<subjectId>`
- `scope`: `provider_effect:<provider>`
- `reconciliationTag`: `pvna1.<effect-name-with-dashes>.<subject-without-dashes>`

The provider connection is not an input. A reconnected account must not produce a second key for the same intent. `requestFingerprintToken` (a UUID) may bind extra immutable inputs; it changes only the stored fingerprint.

Write the reconciliation tag into a field the provider echoes back (a lead custom variable, a name suffix, a message reference). Never put a person's identifier in it.

## Claim outcomes

| Claim outcome          | Executor result                       | What it means                                      |
| ---------------------- | ------------------------------------- | -------------------------------------------------- |
| `claimed`              | calls `perform`                       | First holder of the effect.                        |
| `completed`            | `accepted` or `confirmed`, `replayed` | Already done. No call is made.                     |
| `in_flight`            | `in_flight`                           | Another execution holds a live lease. No call.     |
| `failed_permanently`   | `failed`, not retryable               | An earlier attempt was rejected for good.          |
| `fingerprint_conflict` | `blocked`                             | Stored fingerprint differs. Never call.            |
| `expired_claim`        | reconciles, then maybe `perform`      | A holder's lease lapsed. Its call may have landed. |

## The perform result

`perform` returns a `ProviderCallOutcome` (`packages/application/src/outreach-ports.ts`):

| Outcome                      | Executor action                              | Use it when                                      |
| ---------------------------- | -------------------------------------------- | ------------------------------------------------ |
| `accepted` with `externalId` | `complete`, state `confirmed`                | The response names the created resource.         |
| `accepted` with null id      | `complete`, state `accepted`                 | Success with no id (an empty 200).               |
| `rejected`, retryable        | `release`, retry through the outbox          | A definite refusal that proves nothing happened. |
| `rejected`, not retryable    | `fail`, an operator decides                  | A definite permanent refusal.                    |
| `ambiguous`                  | reconcile, then `release` or `markAmbiguous` | Timeout, reset, or an unreadable answer.         |

Only claim `rejected` when the provider answered with an error. A timeout, a dropped connection or a malformed 2xx may hide a delivered message, so it is `ambiguous`. Releasing after an ambiguous result reopens the double contact.

## Reconcile

`reconcile(identity)` asks the provider whether a resource carrying `identity.reconciliationTag` exists. It returns one of:

- `confirmed` with an `externalId`: the effect happened. The executor completes the claim.
- `absent`: the provider was searched over a window that covers the attempt and holds nothing. This is the only answer that allows another call.
- `indeterminate` with a `reasonCode`: the provider cannot answer, or the retention window passed. The executor marks the claim ambiguous and stops.

If the provider has no queryable resource, return `indeterminate`. Do not return `absent` to make progress. `sendTriageReply` does this and leaves the decision to a settlement sweep.

## expired_claim

A previous holder's lease lapsed without finishing. The store has already taken over the lease and cleared any stale ambiguity mark. The executor reconciles before it performs anything.

What you do:

- Write a truthful `reconcile`. Nothing else is needed in `perform`.
- If reconcile returns `indeterminate`, expect `ambiguous` and an operator alert. Do not retry around it.
- Do not shorten the lease to hurry. Leases must be 30 to 3600 seconds. A longer lease costs latency, never safety.

## fingerprint_conflict

The stored request fingerprint differs from this one. The intent columns are immutable by design, so this means corruption or a code path that rebuilt the intent differently. The executor returns `blocked` and never calls.

What you do:

- Do not call the provider and do not change the key to get past it.
- Raise an operator alert (`raiseProviderEffectAlert`) and find what produced a different fingerprint.
- Do not edit or delete the record by hand. A hosted database change needs explicit approval and target verification (`AGENTS.md`).

## After the executor returns

`providerEffectFollowUp(result)` is the only mapping from result to next step:

- `done` for `accepted` and `confirmed`.
- `retry_through_outbox` for `in_flight`, `reconciled_absent` and a retryable `failed`.
- `alert_operator` for `ambiguous`, `blocked` and a permanent `failed`. There is no path from `ambiguous` back to a send.

Settle the business row after the executor returns, in its own short store call. A replayed `accepted` result without the provider answer in memory means the answer was lost: settle it as ambiguous for reconciliation, as `sendTriageReply` does.

## Tests

- Use `InMemoryProviderIdempotency` and `FakeOutreachSendProvider` from `packages/testkit/src/provider-fakes.ts`. The fake provider's `deliveries` list is the count of real side effects. A test that ends with two entries for one intent has reproduced the bug.
- `observedTransactionOpen` on the fake provider checks that no call ran inside a transaction.
- Run `runProviderEffectConformance` (`packages/testkit/src/provider-effect-conformance.ts`) against any new `ProviderIdempotencyPort` implementation. In memory it runs from `packages/testkit/test/provider-effects.test.ts`.
- The live database lane is `scripts/local/verify-worker-database-access.ts`, run by `pnpm test:worker-foundation`. It needs a disposable local stack. Do not run it against anything else.
- Assert with `assertNoPersonalData` (`packages/testkit/src/personal-data-canary.ts`) that events, logs and thrown errors carry no personal data.
