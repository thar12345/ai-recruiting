# Sourcing scoring repair

PRO-296 makes a Sourcing run complete only when every eligible result has one
complete evaluation tied to that run's saved profile and strategy. A failed
scoring run remains readable. Its Candidates card reports the whole-run count
as “X of Y candidates fully scored” and shows **Scoring incomplete**.

An active Member opens the exact run in the Role's Sourcing tab and presses
**Retry scoring**. The protected action checks the Role and Company are active,
the requested run and latest evaluation job still match the displayed run,
that no other run or live scoring claim occupies the Role, and that the saved
profiles and pinned strategy are available. It creates a successor evaluation
job and an IDs-only outbox event. The worker evaluates only missing candidates
from stable original cohorts; existing evaluations and criterion evidence stay
unchanged. A replay of the same request key returns the same receipt. The
control requests no Crust search and no enrichment.

Each cohort has three durable attempts in one evaluation job. Missing,
duplicate or invalid model profiles cannot fill another candidate's slot.
Valid peers are retained. Exhaustion or a provider/configuration refusal
leaves the run failed with `sourcing_scoring_incomplete`; another bounded
repair requires a new Member click. The card keeps Review and Publish closed
until exact run coverage is complete. A no-judgement historical run repairs
deterministic or Not ranked evidence without a model call.

If the action reports that the saved source is unavailable, do not rerun search
under the old run ID or fabricate an evaluation. Investigate the protected
profile snapshot, strategy version and source checksum. If it reports a
conflict or active run, reload the exact run before retrying. Previously
approved or rejected candidates, skipped reviews, published memberships and
outbox history are preserved by repair. An older run's repair cannot replace
a newer run's current Candidacy score.

The database migration is a contract change: deploy compatible web and worker
runtimes with the new schema floor, and let already-running older workers
drain before applying it. This runbook does not attest any hosted migration,
live provider result or repair of real production data.
