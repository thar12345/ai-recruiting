# Role-scoped sending inboxes implementation plan

| Field                    | Value                                                        |
| ------------------------ | ------------------------------------------------------------ |
| Status                   | `Draft`                                                      |
| Owner                    | `Engineer B`                                                 |
| Tracking                 | `N/A`                                                        |
| Target                   | `V1`                                                         |
| Target branch            | `main`                                                       |
| Verified repository base | `cf13f4d94faea42e590ade455798574a50e46c22`                   |
| Last verified            | `2026-08-31`                                                 |
| Review cadence           | Before each slice starts, and whenever the send loop changes |

## Outcome

A Role holds one or more sending inboxes exclusively, so its throughput is a
property of how many mailboxes it owns rather than a fixed thirty a day, and no
second Role can quietly consume the capacity a live campaign depends on. A
warmed inbox that no Role holds is a first-class spare, which is what removes
the four-to-five day warm-up from the critical path for every Role after the
first.

### Success measures

- A Role with two assigned inboxes can be configured for more than one inbox's
  daily cap, and the effective figure the Outreach tab reports is the sum of its
  assigned inboxes rather than one inbox's ceiling.
- Assigning an inbox already held by another Role is refused by the database,
  not by application care.
- Archiving a Role returns its inboxes to the spare pool, and a paused Role
  keeps them.
- The Company page names which Role holds each inbox, and offers no ordering.

## Current evidence

Verified against `cf13f4d` rather than against the pull requests that produced
it:

- `app.campaign_versions.sending_inbox_id` is `not null`: the binding is one
  inbox per **campaign version**, not per campaign and not per Role. Versions
  are immutable, so a sequence edit re-declares the inbox set.
- `app.campaigns` carries `campaigns_role_id_key unique (role_id)`, so a Role
  has at most one campaign. The current model therefore behaves as one inbox per
  Role while expressing it at the wrong grain.
- `app.sending_inboxes` has `sending_domain_id` and `company_id` and **no Role
  or campaign column**. Nothing in the schema can answer "which Role holds this
  inbox", which is why the Company page card hard-codes its content.
- `selectCampaignInbox` in `packages/domain/src/outreach-setup.ts` falls back to
  the first sendable inbox on the domain when a campaign names none. Nothing
  checks whether another campaign already holds it.
- `app.role_status` is `draft | active | paused | archived`. There is no
  `filled` state, so "the Role is filled" is `archived`.
- The domain is already company-scoped and shared: the sending loader joins
  `live_domain.company_id = role_row.company_id`, so a second Role at a Company
  correctly sees the existing domain rather than being offered a new one.

## Scope

In scope: the assignment model and its exclusivity, reclamation on archive, the
effective-capacity calculation, the Outreach tab's inbox list, the Company
page's read-only register, and the PRD amendments these force.

Out of scope: send-time rotation across a Role's inboxes, which belongs with the
send loop that does not yet exist; per-inbox bounce and complaint tracking
(V1-OUT-27 promises it and nothing implements it); provider synchronisation of
warm-up state.

## Sources and decisions

- `docs/PRD.md` V1-OUT-1…5, V1-OUT-26/27 define the sending contract. The PRD
  states one campaign per Role and a per-inbox daily cap, and is **silent** on
  whether two Roles may share an inbox. That silence is what this plan closes.
- `docs/BUILD_PLAN.md` B1 says "second inbox = headroom for another role + warm
  spare", which is the intent this plan makes explicit and enforceable.
- ADR 0001 governs the migration and grant contract.

### Decisions taken

**Assignment lives on the inbox, keyed to the Role.** `assigned_role_id` makes
exclusivity structural rather than a rule application code must remember, gives
the spare pool a real state (`null`) instead of an absence, and survives the
version churn that a campaign-version join table would expose capacity to.

**Drift is prevented by composite key, following the schema's own idiom.**
`sending_inboxes_id_company_key`, `candidacies_id_role_key` and
`job_description_versions_id_role_key` already bind ownership this way. A unique
`(id, assigned_role_id)` plus a composite reference from the campaign version
means a version cannot name an inbox its Role does not hold.

**Reclamation happens on archive only.** A paused Role keeps its inboxes: pausing
is temporary, and a resumed Role that lost its warmed capacity would wait out the
warm-up again, which is the cost this whole model exists to avoid.

**The Company page becomes a read-only register.** This **amends V1-OUT-1**,
which currently reads "One modal, two entry points (Outreach card and Company
page infra card)", and the B1 row whose acceptance is "Ordering from either
entry point hits the same flow". Ordering is anchored to a Role because it
creates that Role's campaign version, and a Company page has no Role in context.

## Architecture and contract impact

- Schema: one new column, one unique constraint, one composite reference, and a
  reclamation path. `app.sending_inboxes` is empty in the dormant baseline, so
  no row is rewritten.
- Domain: effective capacity becomes a sum over a Role's assigned inboxes;
  `selectCampaignInbox` gains the notion of an inbox a Role does not hold.
- The launch gate keeps its shape: at least one assigned, warmed inbox with a
  derived cap.

## Delivery graph

| ID  | Slice                                           | Depends on | Migration |
| --- | ----------------------------------------------- | ---------- | --------- |
| S1  | Assignment column, exclusivity, reclamation     | —          | **Yes**   |
| S2  | Effective capacity and the launch gate          | S1         | Yes       |
| S3  | Outreach tab: a Role's inbox list and its total | S2         | No        |
| S4  | Company page read-only register                 | S1         | Yes       |
| S5  | PRD and BUILD_PLAN amendments                   | —          | No        |

## Concurrency and conflict map

`MAX_SCHEMA_REVISION` is a single constant and the local Supabase stack is one
Docker deployment on fixed ports. S1, S2 and S4 each take the migration lane and
**cannot overlap with the Instantly provisioning work**, which needs its own
migration for the worker grants on the sending functions. Serialise on the
`/tmp/provena-db.lock` mutex and agree the lane before starting any slice here.

S5 touches `docs/PRD.md`, which other planning work also edits.

## Rollout and recovery

Additive. Every inbox starts unassigned, which reads as the spare pool, so the
product behaves exactly as it does today until an assignment is made. Rollback
is a forward migration dropping the column and its constraints.

## Validation evidence

Each slice runs `pnpm check`; S1, S2 and S4 additionally run
`pnpm check:foundation` and `pnpm backup:recovery:smoke` **before**
`pnpm test:e2e`, per the validation contract. S3 and S4 run `pnpm test:e2e`.

## Open decisions

| Decision                                                                  | Options                                                                                 | Owner      | Needed by     |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------- | ------------- |
| How sends distribute across a Role's inboxes                              | Round-robin per send, fill-then-spill, or per-batch assignment                          | Engineer B | The send loop |
| Whether sender identity may differ per inbox                              | V1-OUT-3 sets it per campaign today, so all of a Role's inboxes send as the same person | Product    | S2            |
| Where the daily cap is counted                                            | Per inbox across every campaign using it, never per campaign                            | Engineer B | The send loop |
| Whether an archived Role's inbox is reassignable immediately or cools off | Immediate, or a quarantine window after a campaign stops                                | Product    | S1            |

## Progress log

| Date         | SHA       | Change or evidence                                                                                                           | Next step                               |
| ------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `2026-08-31` | `cf13f4d` | Plan drafted after establishing that the current binding is per campaign version and that the PRD is silent on inbox sharing | Agree the migration lane, then start S1 |
