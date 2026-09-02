# Role-scoped sending inboxes implementation plan

| Field                    | Value                                                              |
| ------------------------ | ------------------------------------------------------------------ |
| Status                   | `Superseded`                                                       |
| Owner                    | `Engineer B`                                                       |
| Tracking                 | `N/A`                                                              |
| Target                   | `V1`                                                               |
| Target branch            | `main`                                                             |
| Verified repository base | `cf13f4d94faea42e590ade455798574a50e46c22`                         |
| Last verified            | `2026-08-31`                                                       |
| Superseded               | `2026-09-01` by [`role-sending-setup.md`](./role-sending-setup.md) |
| Review cadence           | Before each slice starts, and whenever the send loop changes       |

> **Superseded on 2026-09-01 by
> [`role-sending-setup.md`](./role-sending-setup.md).** Kept for the reasoning
> below, which is still worth reading: the Instantly ordering constraints, the
> five-accounts-per-domain ceiling, and the finding that the checked binding was
> per campaign version rather than per Role all carried forward. What did not
> carry forward is the shape. A Role now owns its **domain** rather than holding
> mailboxes on a shared one, so there is no assignment, no exclusivity to
> enforce, and no spare pool — the domain says which Role a mailbox belongs to.
> Two specific conclusions here are now reversed: sender identity was settled on
> 2026-08-31 as one per Role because a Role has one hiring manager, and it is
> now a property of each mailbox because each mailbox is a different person; and
> reclamation on archive is gone, because archiving a Role keeps its sending
> assets attached so un-archiving restores them. Do not treat anything below as
> current behaviour.

## Outcome

A Role holds one or more sending inboxes exclusively, so its throughput is a
property of how many mailboxes it owns rather than a fixed thirty a day, and no
second Role can quietly consume the capacity a live campaign depends on. A
warmed inbox that no Role holds is a first-class spare, which is what removes
the four-to-five day warm-up from the critical path for every Role after the
first.

### Success measures

- A Role with two assigned inboxes reports the sum of their caps as its
  effective capacity, rather than one inbox's ceiling.
- The Outreach tab makes it visible that a Role's capacity is limited by how
  many mailboxes it holds, so the CPL can see when more throughput needs a
  purchase rather than a setting.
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
- **An inbox is a purchased asset, not a row.** Inboxes arrive from Instantly's
  done-for-you order (`POST /api/v2/dfy-email-account-orders`), which
  `docs/INTEGRATION_API_READINESS.md` records as a chargeable side effect
  requiring a paid plan and a payment method, and which the provider spike plan
  records as irreversible: "an ordered domain cannot be un-ordered". Google and
  AirMail allow **up to five accounts per domain**; Microsoft/Outlook is quoted
  at 50-100. Each mailbox then warms for four to five days before it can send.
- Nothing in the checked code places that order. The order flow appends one
  `app.outbox_events` row and stops, and no dispatcher drains it, so every
  inbox this plan allocates is bookkeeping over an asset Instantly owns.
- The domain is already company-scoped and shared: the sending loader joins
  `live_domain.company_id = role_row.company_id`, so a second Role at a Company
  correctly sees the existing domain rather than being offered a new one.

## Scope

In scope: the assignment model and its exclusivity, reclamation on archive, the
effective-capacity calculation, the Outreach tab's inbox list, the Company
page's read-only register, and the PRD amendments these force.

Out of scope: **ordering additional mailboxes**, which is an Instantly
done-for-you call and therefore gated on the outbox dispatcher and the provider
adapter that do not yet exist. This plan allocates and reclaims inboxes that
already exist; it does not buy them. Also out of scope: send-time rotation
across a Role's inboxes, which belongs with the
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

**The binding is checked when it is written, not held as a constraint.** An
earlier draft proposed a composite key so a campaign version could not name an
inbox its Role does not hold. That conflicts with reclamation: versions are
immutable, so every historical version still names the inbox it used, and a
standing composite reference would either block an archived Role's inbox from
returning to the pool or invalidate the record of what actually sent. The rule
is therefore enforced inside `order_sending_domain` and `launch_campaign` - a
version may only bind an inbox its Role currently holds - and an old version
stays an honest record of what was used at the time. The composite idiom below
still applies to ownership that never moves.

**Company ownership is still keyed compositely, following the schema's idiom.**
`sending_inboxes_id_company_key`, `candidacies_id_role_key` and
`job_description_versions_id_role_key` already bind ownership this way. A unique
`(id, assigned_role_id)` plus a composite reference from the campaign version
means a version cannot name an inbox its Role does not hold.

**Capacity is bought, so the model must not pretend otherwise.** Giving a Role a
second inbox is a purchase with a four-to-five day lead time, not a
configuration change, and a warm spare is a mailbox being paid for while it
sends nothing. That is a defensible insurance premium against the warm-up being
the binding constraint on first submission, but it is a cost decision for the
account owner rather than a default this plan should assume. The five-per-domain
ceiling is a provider and plan constraint: per the dossier it is validated at
order time and the raw provider error is kept, never encoded as a domain rule.

**Reclamation needs the Role archived and its campaign quiet.** Archiving alone
is not enough: if the archived Role's campaign still has members mid-sequence,
reassigning immediately puts a new Role on a mailbox that is still finishing the
old Role's sends, and the two share one daily cap with nothing saying so. The
condition is archived **and** no in-flight membership or enrolment, which is a
state rather than a timer.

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

| Decision                                                                  | Options                                                                                                                                                                      | Owner         | Needed by                                   |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------- |
| How sends distribute across a Role's inboxes                              | Round-robin per send, fill-then-spill, or per-batch assignment                                                                                                               | Engineer B    | The send loop                               |
| ~~Whether sender identity may differ per inbox~~                          | **Settled 2026-08-31: it may not.** A Role has one hiring manager, so every inbox a Role holds sends as that person. V1-OUT-3's per-campaign identity already expresses this | Product       | Settled                                     |
| Where the daily cap is counted                                            | Per inbox across every campaign using it, never per campaign                                                                                                                 | Engineer B    | The send loop                               |
| Whether an archived Role's inbox is reassignable immediately or cools off | Immediate, or a quarantine window after a campaign stops                                                                                                                     | Product       | S1                                          |
| How many mailboxes to buy per domain up front                             | One per expected concurrent Role, plus a spare, against the five-per-domain ceiling and the per-mailbox cost                                                                 | Account owner | The pilot order                             |
| What happens when a Company needs a sixth mailbox                         | A second sending domain, which is another chargeable order and another warm-up                                                                                               | Product       | Before a Company runs five concurrent Roles |
| Whether a spare is worth its cost                                         | A paid idle mailbox against a four-to-five day wait for the next Role                                                                                                        | Account owner | The pilot order                             |

## Progress log

| Date         | SHA       | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Next step                                                                       |
| ------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `2026-08-31` | `cf13f4d` | Plan drafted after establishing that the current binding is per campaign version and that the PRD is silent on inbox sharing                                                                                                                                                                                                                                                                                                                                                                                                                     | Agree the migration lane, then start S1                                         |
| `2026-08-31` | `cf13f4d` | Corrected after review: the first draft treated an inbox as a row to allocate. An inbox is a mailbox bought from Instantly's done-for-you order - chargeable, irreversible, capped at five per domain on Google and AirMail, and four to five days from usable. Ordering more is out of scope until the dispatcher and adapter exist, and the cost of a spare is an open decision for the account owner rather than a default                                                                                                                    | Confirm the pilot order quantity before S1                                      |
| `2026-08-31` | `08aa6ac` | Two corrections before S1. The composite key proposed to bind a version to its Role's inbox conflicts with reclamation, because versions are immutable and every historical one still names the inbox it used; the rule moves into the write path instead. Reclamation needs the Role archived **and** its campaign quiet, since an archived Role whose members are mid-sequence would otherwise share a mailbox with whoever took it next. Sender identity is settled: a Role has one hiring manager, so all of its inboxes send as that person | Start S1                                                                        |
| `2026-09-01` | `f362a90` | S1, S2, S4 and S5 implemented and opened as #151, #152, #154 and #153. Two defects surfaced while building rather than while planning: selectCampaignInbox could hand a Role an inbox another Role held, and order_sending_domain assigned nothing, which would have left every ordering Role with no usable inbox and a tab reading as though no domain existed. S3 folded into S2, because the Outreach tab change was a few lines once capacity existed and splitting it would have divided one thought across two reviews                    | Review the stack, then answer the three ordering questions from the pilot order |
| `2026-09-01` | `38cc5bb` | Superseded by [`role-sending-setup.md`](./role-sending-setup.md). The product owner and CEO moved domain ownership to the Role, which removes assignment, exclusivity, reclamation and the spare pool together, and moves sender identity onto the mailbox. This plan is closed rather than re-planned                                                                                                                                                                                                                                           | None; follow the successor plan                                                 |
