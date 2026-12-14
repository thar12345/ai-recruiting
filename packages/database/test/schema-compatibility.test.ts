import { describe, expect, it } from "vitest";

import {
  evaluateSchemaCompatibility,
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
  MIN_SCHEMA_REVISION,
  WEB_MIN_SCHEMA_REVISION,
  WORKER_MIN_SCHEMA_REVISION,
} from "../src/schema-compatibility.js";

/** One revision past what this build knows how to talk to. */
const revisionBeyondMaximum = String(Number(MAX_SCHEMA_REVISION) + 1);
// The runtime minimum main's band revisions were written under; a later LinkedIn
// layer raises MINIMUM_RUNTIME_SCHEMA_REVISION past every one of them.
const bandRuntimeMinimum = "20261117030958";

// The ledger floor a database at an autonomous sourcing revision recorded. Reply
// capture later raised the floor, which those databases never applied.
const autonomousSourcingLedgerFloor = "20261117030958";

describe("schema compatibility", () => {
  it("requires the combined Sourcing and Sending runtime floor", () => {
    // F6 adds `request_sourcing_run`, `claim_sourcing_run`,
    // `persist_sourcing_run_chunk`, `complete_sourcing_run`,
    // `fail_sourcing_run`, `dead_letter_sourcing_run` and the recreated
    // `load_sourcing_workspace`/new `load_sourcing_run_results_page`. Both
    // the web app (request + results page) and the worker (the five doors)
    // now depend on this migration, so both floors and the head all raise
    // to it together.
    //
    // F7 (PRO-257) drops and recreates `load_sourcing_run_results_page`
    // again (match_rank keyset, matchScore/signalScores on each row) and
    // rewrites `persist_sourcing_run_chunk` to validate and write the same
    // three columns, so both floors and the head raise once more.
    //
    // F8 (PRO-258) adds the two worker-only resolve-tool doors and recreates
    // `load_sourcing_workspace` for the new `progressDetail` projection, so
    // both floors and the head raise again to the revision it replaces.
    //
    // The ambiguity-dwell revision then raises the head alone: it widens one
    // check constraint with a code only its own new sweep writes, and that
    // sweep is a door only a newer worker calls, so neither runtime window
    // moves with it.
    //
    // Scoped Sending acceptance raises the head again and, with it, the
    // worker floor and the revision's own stored minimum: its doors are
    // worker-only, so the web floor stays where the Sourcing work left it.
    //
    // F9 (PRO-259) reshapes `record_sourcing_chat_turn_progress` (credits)
    // and `complete_sourcing_chat_turn` (preview) and recreates
    // `load_sourcing_workspace` again for the new `preview` projection, so
    // both floors and the head raise once more.
    //
    // F10 (PRO-260) widens `record_sourcing_chat_turn_progress`'s accepted
    // label set with `exploring_values`, so both floors and the head raise
    // once more.
    //
    // F11 (PRO-261) widens `record_sourcing_chat_turn_progress`'s accepted
    // label set again with `finding_companies`, so both floors and the head
    // raise once more.
    //
    // F12 (PRO-262) reshapes `complete_sourcing_chat_turn` (web_sources) and
    // recreates `load_sourcing_workspace` again for the new `webSources`
    // projection, so both floors and the head raise once more.
    //
    // F13 (PRO-263) widens `complete_sourcing_run`'s return outcome set (a
    // new "evaluating" value) and reshapes `load_sourcing_run_results_page`
    // (judgementCriteriaCount, tier, rankingReason, fullyScored). Older
    // runtime code reading either result would fail closed rather than
    // silently misreading it, so both floors and the head raise to this
    // revision itself.
    //
    // SLK-03 adds Slack channel doors; sourcing activation and scoring raise
    // the shared floor to 20260923073824. SLK-07 delivery recovery and SLK-09
    // decisions/threads raise both runtime minimums in turn. The Toronto
    // sending window advances the checked head without raising those minimums.
    // PRO-297's filtered read and the reviewed activation time zone are both
    // web-only, so only the web minimum follows them to the head.
    //
    // The sourcing chat failure-diagnostics revision reshapes
    // `fail_sourcing_chat_turn` (two optional trailing parameters -- a bounded
    // reason and the model's rejected envelope) and the worker's own
    // repository adapter now always calls the widened form, so the worker
    // floor and the head both raise to it; no web code calls this door, so
    // the web floor stays where PRO-297 left it.
    //
    // The checklist-bands revision (S1, PRO-300) reshapes
    // `claim_sourcing_chat_turn`'s own return shape (a new `reasoning_effort`
    // column and `schema_version` 3) and `load_sourcing_run_results_filtered_page`'s
    // row and run keys (`band`, `checklistEvidence`, `displayedScore`, `kind`,
    // `matchCount`, `nearMissCount`, `hiddenCount`) -- the worker's and web's
    // own repository adapters always call the widened forms, so both runtime
    // minimums and the checked head all raise to it.
    //
    // S4 (PRO-304) part 1 (20260928000000) drops and recreates
    // `claim_sourcing_chat_turn` (answers_json, base_version_estimated) and
    // `load_sourcing_workspace` (each turn's questions/answers/estimate, plus
    // latest_estimate_json), and reshapes `request_sourcing_chat_turn` and
    // `complete_sourcing_chat_turn` with new overloads the worker's and web's
    // adapters always call. Part 2 (20260928010000, prompt v11) is additive
    // to the prompt row alone, but every S4 door's schema_version literal
    // moved 4 -> 5 in the same part-1 migration, so both runtime floors and
    // the checked head all raise to the combined head.
    //
    // S5a (PRO-303) drops and recreates `claim_sourcing_run_page` (a new
    // `pool_as_of_date` output column) and `load_sourcing_workspace` (the
    // lineage/find-more projection), and adds the checked 13-arg
    // `request_sourcing_run` overload the web repository adapter now always
    // calls. All three doors are called by both runtimes (the web action
    // requests a run and reads the workspace; the worker claims scan pages),
    // so both floors and the checked head raise to the combined head.
    //
    // S6 (PRO-305, 20260930000000) drops and recreates `begin_sourcing_judgement_batch`
    // (reasoning_effort, run_kind, each criterion's role/requirementId, each
    // row's codeChecklistEvidence/provisionalBand/provisionalMatchScore) and
    // widens `load_sourcing_run_results_filtered_page` (scoringState,
    // notFullyScored) and `load_sourcing_workspace` (pendingJudgementCount)
    // -- the worker's evaluation batch loop and the web results/workspace
    // reads always call the widened forms, so both floors and the checked
    // head raise to the combined head; the two prompt-only migrations that
    // follow (20260930010000, 20260930020000) carry the head further with no
    // additional schema shape change.
    //
    // S7 (PRO-306, 20261001000000) drops and recreates
    // `claim_sourcing_run_page` again (a new `remaining_credit_milli` output
    // column the worker's scan adapter requires exactly), so the worker floor
    // and the head raise to it; both runtime floors follow the head, as every
    // sourcing revision has.
    //
    // S7 (PRO-306, 20261001010000) is the prompt-only chat v13 migration: it
    // carries the head and both floors further with no schema shape change,
    // exactly as the earlier prompt-only migrations did; 20261001020000 is
    // chat v14, the same again. The Contact summary correction at
    // 20261001030000 replaces a compatible read function and raises only
    // the checked head.
    // The final Slack train follows main's checked head. Intro delivery and
    // its reconciliation are additive; post-intro resubmission raises the
    // floor, then the inactive-owner read raises it again. The Role
    // scheduling command is the newest web door; the worker requires the
    // intro-send migration. Weekly approval counting is additive.
    //
    // T1 (PRO-308, 20261003000000) widens the checklist evidence constraint to
    // admit schema v4 and patches two judgement functions to accept it. A
    // build that predates it cannot read a v4 row, so both floors and the
    // checked head raise to it; 20261003010000 is the schema-only chat v15
    // prompt migration and carries the head and both floors one step further.
    //
    // T4 (PRO-311, 20261004000000) drops and recreates
    // `private.load_company_facts` with four more output columns (headcount,
    // last round type and date, and the dated funding rounds) that the worker
    // and the zero-cost rescore read by name. An older worker would also write
    // snapshots without those fields, so the head and every floor raise to it.
    //
    // T7 (PRO-314, 20261004050000) is the teaching chat prompt v16 and carries
    // the head and the floors one step further.
    //
    // M0 (PRO-315, 20261005000000) replaces `claim_sourcing_run_page` on an
    // unchanged signature so a checklist scan stops at twenty pages, not ten.
    // Either build is safe against either database, because the credit cap is
    // enforced in SQL, but a build that reserves history and projects the Run
    // card for twenty pages must not run against a database that stops at
    // ten, so the head and the floors raise to it, as every sourcing revision
    // has.
    //
    // M1 (PRO-316, 20261005010000) widens the checklist evidence constraint and
    // the two judgement functions to admit schema v5 (`companyRoundOn`). A
    // build that predates it cannot read a v5 row, so the head and every
    // floor raise to it.
    //
    // 20261005020000 is the schema-only chat prompt v17, whose output schema
    // makes `raisedWithinMonths` a required key of a definition predicate. An
    // older build's strict predicate rejects that key, so the head and every
    // floor follow it, as they did for v13 to v16.
    //
    // 20261005030000 is the teaching chat prompt v18 (M4, PRO-319): v17's schema
    // and a new template. The head and every floor follow it, as they did for
    // v13 to v17.
    //
    // M5 (PRO-320, 20261006000000) replaces `claim_sourcing_run_page` again on
    // its unchanged signature so a checklist scan stops at forty pages, not
    // twenty. The credit cap is still enforced in SQL, but a worker built before
    // this revision ends its page loop at ordinal 25 and would dead-letter a
    // scan the new database lets run past it, so the head and every floor raise
    // to it.
    //
    // 20261007000000 is chat prompt v19 (M7, PRO-322): v18's schema and one
    // changed template paragraph. The head and every floor follow it, as they
    // did for v13 to v18.
    //
    // 20261008000000 is sourcing chat threads (PRO-326): a Role owns several
    // strategies, and the workspace read, the turns table's generated column
    // and the run request's lock change under any older build, so the head and
    // every floor raise to it.
    //
    // 20261008010000 is the overlap facet on the results reader (PRO-327): the
    // row reader checks its keys exactly, so a build from before this revision
    // refuses every results row once `alsoIn` is present, and the head and
    // every floor raise to it.
    //
    // 20261009000000 is the review facets (PRO-329): a page-scoped review read
    // and a 12-argument results reader whose `p_review` narrows by decision.
    // The web adapter calls the overload, so a build from before this revision
    // cannot overlap it and the head and every floor raise to it.
    //
    // 20261010000000 retires the candidate review Skip command and the queue and
    // detail reads (PRO-333). A build from before PRO-332 called them, so the
    // head and every floor raise to it.
    // The starting mailbox allowance is a data-only policy change. Existing
    // runtimes read the same shape, so only the checked head advances.
    //
    // 20261012150000 pins the judge's input projection and the checklist
    // evaluator in the judgement lineage (PRO-343). Checklist evidence v6 adds
    // `evaluatorVersion`, and a build from before it throws on a stored v6 row
    // when it reads a results page, so the head and every floor raise to it.
    // The 11-argument settle door stays as a wrapper, so the floor does not
    // rest on the new door.
    //
    // 20261012150100 stores the presentation context of an approval or
    // rejection (PRO-344): a nullable column and two doors with a trailing
    // `p_context`, the old signatures kept as wrappers. A worker never calls
    // them and a web build from before it still works through the wrappers, so
    // the ledger floor and the worker minimum stay. The current web build calls
    // the new signatures, so only its minimum and the head move.
    //
    // 20261012150200 is the candidate decision lineage read (PRO-345): a
    // worker-only report door nothing calls yet. It is purely additive, so only
    // the head moves and the floors stay at 20261012150000.
    //
    // 20261012150300 adds the post-introduction stage doors (PRO-349): a write
    // and a read that only the web adapter calls. No existing function or
    // table changes shape and no worker code calls either, so the stored
    // ledger floor and the worker minimum stay at 20261012150000, and only the
    // web minimum follows the head: a web build with the Candidates progress
    // section must not run against a database without the doors.
    //
    // 20261012150400 requires a reason on approval (PRO-346): the 16-argument
    // approve door and a feedback kind. The 13- and 12-argument signatures stay
    // as wrappers that record no reason, so a web build from before it keeps
    // approving during the deploy window and the ledger floor and the worker
    // minimum stay. They are dropped in a follow-up migration once the web
    // floor has moved past this revision. The current web build calls the new
    // signature, so only its minimum and the head move. A pre-PRO-346 web build
    // cannot read the facets of a run holding an approval written after this
    // revision, because its strict reader knows only the three rejection
    // source kinds; that page reads as unavailable until the build is replaced.
    //
    // 20261012150500 stores a Member's per-criterion verdict corrections with a
    // decision (PRO-347): a new table, a 17-argument approve and a 20-argument
    // reject with a trailing `p_criterion_corrections`, and a 7-argument review
    // facets overload. The 16-, 13-, 12-, 19- and 18-argument signatures and the
    // 6-argument facets stay as wrappers, and the 6-argument rows are byte for
    // byte the ones they were, so no deployed build misreads anything and the
    // ledger floor and the worker minimum stay. The current web build calls the
    // new signatures, so only its minimum and the head move.
    //
    // 20261012150600 records each Company's data-use policy (PRO-348). It is
    // additive for a build from before it: nothing it reads changes shape, and
    // a Company that build creates simply has no policy row, which reads as
    // unknown and excluded. So the ledger floor and the worker floor stay at
    // 20261012150000. The web adapter now calls three doors that exist only
    // here (creation with its opt-in, record, load), so a web build from this
    // revision raises its own floor: against an unmigrated database it fails
    // readiness instead of failing at a Member's click.
    //
    // 20261012150700 is the calibration label samples (PRO-350): a new table, a
    // nullable run column, a worker door nothing deployed calls yet, and a
    // same-signature redaction door that also honours the sample hold. A build
    // from before it reads and writes the same shapes, so only the head moves
    // and every floor stays at 20261012150000.
    //
    // 20261012150800 adds the protected attribute rule usage report (PRO-354):
    // a worker-only read door nothing deployed calls, so it is purely additive
    // and only the head moves.
    //
    // 20261012150900 adds the final outcomes hired, offer_declined and
    // rejected_by_client to the pipeline enum (PRO-349). open_candidacy and
    // transition_candidate are recreated with the same signatures and shapes,
    // and no worker code reads a pipeline label, so the stored ledger floor and
    // the worker minimum stay at 20261012150000. Only the web reads a terminal
    // row: a build from before this revision would refuse the new labels in the
    // progress section at click time, so the web minimum follows the head.
    //
    // 20261012151000 is the calibration labels (PRO-351): a new table, a unique
    // key on a table nothing deployed reads, and two web-only doors no deployed
    // build calls. A web build from before it simply does not render the
    // Calibration card, so only the head moves and every floor stays.
    // Scoped submission-link normalization changes only the private lookup,
    // so the head advances while the existing runtime floors remain.
    // Full saved-profile and Role Brain claims add a strict input key and
    // activate prompt v2, so the coordinated runtime floor follows this head.
    //
    // 20261012220000 is the training dataset reader (PRO-359): a new NOLOGIN
    // role, column grants and policies no runtime holds, a new table and a door
    // only an operator script calls. Neither runtime reads or writes anything
    // introduced here, so only the head moves.
    //
    // 20261012231252 widens the stored decision context's view list with
    // "focus" (PRO-370): a replaced validator with the same signature that
    // accepts strictly more. A build from before it never sends "focus", so the
    // stored ledger floor and the worker minimum stay at 20261012204221. A web build that sends
    // it against a database without this revision would fail at the Member's
    // decision, so the web minimum follows the head and readiness fails first.
    //
    // 20261013070000 revokes the web grant on the 17-argument pre-opt-in
    // creation door (PRO-400). The function stays as the owner-run inner door
    // of create_role_draft_with_company_policy_and_job_description, which the
    // deployed web build already calls, and every build from before PRO-348 is
    // already below the 20261012204221 floor. Nothing a runtime reads or
    // writes changes shape, so only the head moves and every floor stays.
    //
    // 20261013071000 drops the 13- and 12-argument approve wrappers (PRO-355),
    // the only path that approved without a reason, and removes the
    // p_reason_optional argument from the approval body and its guard. Only web
    // builds from before PRO-346 called those wrappers, and each of them is
    // already below the 20261012204221 floor, so it fails readiness rather than
    // a Member's click. The deployed web build calls the 17-argument door, whose
    // signature and result shape are unchanged, so only the head moves and
    // every floor and runtime minimum stays.
    //
    // Sourcing prompt v20 corrects the provider schema for judgement ranking.
    // Both runtimes require this immutable prompt activation; older builds
    // must fail readiness against its schema floor.
    //
    // 20261013221711 makes sourcing judgement fail closed. Its ledger row keeps
    // the 20261013194934 floor, so only the head passed through it.
    //
    // 20261013221715 is sourcing chat prompt v21: the routing paragraph makes a
    // named place a pool filter rather than a judgement. Every sourcing chat
    // prompt activation sets the runtime floor to its own revision, so the head
    // and every floor move here together.
    // The Slack presentation reader and writer require the new migration;
    // it follows CSV intake so the ledger floor cannot move backwards.
    //
    // 20261015033448 adds supporting indexes only; nothing a runtime reads or
    // writes changes shape, so only the head moves.
    //
    // 20261015034200 replaces one Sourcing read with a bounded query of the
    // same signature, shape and grants, so again only the head moves.
    //
    // 20261015034938 replaces the Sourcing results page, review facets and
    // approval guard readers, and the two completeness readers beneath them,
    // with set-based queries of the same signatures, shapes, outcomes and
    // grants, and adds one internal helper that no runtime role can execute,
    // so only the head moves.
    //
    // 20261015035609 adds private.load_sourcing_status (PRO-431), a read-only
    // door granted to the web runtime that the Sourcing tab's status route
    // calls. No deployed build calls it and nothing a runtime reads or writes
    // changes shape, so the stored ledger floor and the worker minimum stay at
    // 20261014222656. A web build with the route would fail on the first poll
    // against a database without the door, so the web minimum follows the head
    // and readiness fails first.
    //
    // 20261015231424 adds app.company_logos with its web-only upload and read
    // doors (PRO-451), and recreates load_company_identity and
    // search_active_role_companies with a trailing logo_version column. Older
    // web builds select those reads by column name and never call the new
    // doors, and the worker calls none of them, so the stored ledger floor and
    // the worker minimum stay at 20261014222656. This web build reads
    // logo_version and calls the new doors, so the web minimum follows the head.
    // 20261016054857 adds company-owned sending domains and web-only reuse
    // doors. Existing setup and worker doors retain their contracts, keeping
    // the runtime floor and worker minimum at 20261014222656. This web build
    // calls the new doors, so its minimum advances with the head.
    //
    // 20261017021311 adds the web-only private.archive_role door (PRO-455) and
    // a nullable sending_inboxes.released_at. It also widens five Role Brain
    // reads to answer for an archived Role and locks the Role read in
    // add_role_sending_mailbox, all with unchanged signatures and shapes. The
    // worker calls none of the doors. It does read the two provisioning
    // loaders, which gain trailing archive and release columns that the new
    // worker reads to place no order for an archived Role. An older worker
    // selects only the old columns, so the stored ledger floor stays at
    // 20261014222656. This web build calls the door and this worker needs the
    // columns, so both minimums advance with the head.
    //
    // 20261019032012 is sourcing chat prompt v22 (PRO-461): the title-family and
    // routing paragraphs add a job-fit judgement requirement for a type-of-job
    // search. Every sourcing chat prompt activation sets the runtime floor to
    // its own revision, so the head and every floor move here together.
    //
    // 20261019035514 is sourcing chat prompt v23 (PRO-460): the pool and requirements
    // paragraphs say code narrows the pool by a named employer. Every sourcing
    // chat prompt activation sets the runtime floor to its own revision, so the
    // head and every floor move here together.
    //
    // 20261019064524 resumes a paused sourcing scan after judgement
    // (PRO-449). It replaces three worker-called doors with the same
    // signatures and shapes: the page claim activates a pending job on an
    // already running run, the paged completion numbers evaluation attempts,
    // and the evaluation finalize answers scan_resumed and re-opens the run
    // under a new scan job. A worker that predates it would complete a paused
    // run target_reached on provisional matches and could not claim the
    // re-opened job's pages, so the stored ledger floor and the worker minimum
    // move to this revision. The web runtime calls none of them and keeps its
    // minimum.
    // Name repair and export regeneration are additive. Only the new web
    // calls the name-blocker read; existing worker doors and return shapes stay valid.
    // Sending approval adds a versioned web read. Existing interfaces remain
    // available, so only the web minimum and checked head advance.
    // Explicit non-expiring approval changes no runtime door signature or shape.
    // Existing web/worker builds accept it; only the checked head advances.
    // Activating the existing triage reply prompt changes no runtime contract.
    // All floors stay unchanged.
    //
    // 20261020145703 adds the LinkedIn import doors (PRO-462). The web build
    // calls the request and read doors and the worker calls the row claim,
    // settle, complete and dead-letter doors, so both runtime minimums advance
    // with the head. No existing read answers a new key, no door is dropped
    // or re-signed, and the stored ledger floor stays 20261019064524: the
    // review, rescore, approval and judgement doors are widened in place to
    // admit an import run without changing a shape an older build decodes, and
    // an older build never sees an import run because only a build that calls
    // the new request door can create one.
    // Physical-send deduplication preserves the recording door and accepts older
    // callback arguments; the LinkedIn import runtime minimums remain required.
    // Outbound HTML comparison requires the matching protected settlement
    // functions. Only the worker minimum advances; older runtimes remain valid
    // against the additive database revision.
    // The operator correction is additive; only the checked head moves.
    // Provider text-space comparison must agree with the protected SQL helper.
    // Only the worker minimum advances; the stored floor remains compatible.
    //
    // 20261021003621 adds private.load_role_candidates (PRO-468), the web-only
    // read behind the Candidates tab. It is purely additive, so the stored
    // ledger floor and the worker minimum stay. The web build now draws that
    // tab from the door, so its minimum follows the head: against a database
    // without the door the tab would fail at a Member's visit, so readiness
    // fails first.
    //
    // 20261021003749 adds the analysis kind of sourcing chat turn and the strategy
    // analysis suggestions (PRO-467). The web workspace read gives every turn
    // object kind and analysis keys that the previous web decoder, which checks
    // turn keys exactly, would reject, and the worker claim returns the turn
    // kind and the stored base estimate the previous worker never read and
    // completes through a 17-argument door. The head and every floor move to
    // 20261021003753, the analysis prompt v1 activation, whose request door pins the
    // new capability and so needs both runtimes to know it.
    // Older workers reject allowances above 30. Raise the database floor so they fail readiness,
    // and require the new policy/recovery contract before the new worker starts.
    // The operator-only capacity amendment is additive; deployed runtimes keep their floor.
    //
    // 20261021165008 adds private.load_role_candidate_detail (PRO-469), the web-only
    // read behind the Candidates tab slide-over. It is purely additive, so the stored
    // ledger floor and the worker minimum stay. The web build now draws the slide-over
    // from the door, so its minimum follows the head: against a database without the
    // door the slide-over would fail at a Member's click, so readiness fails first.
    //
    // 20261021233100 adds private.stop_sourcing_chat_turn (PRO-454), a web-only
    // door, and patches two reads to leave a cancelled turn out. Nothing a
    // deployed build reads or writes changes shape, and an older build never
    // sees a cancelled turn because only the new door writes one, so the stored
    // ledger floor and the worker minimum stay.
    //
    // 20261021233200 adds private.stop_sourcing_run (PRO-454), a web-only door,
    // and patches three reads to leave a cancelled run out, and the worker's
    // settlement doors to record a stopped page's spend. It is additive in the
    // same way. The web build calls both stop doors, so its minimum follows
    // this revision: against a database without them a Stop button would fail
    // at a Member's click, so readiness fails first.
    //
    // 20261021233300 re-creates the internal admission helper
    // private.admit_checklist_survivor and patches three reads (PRO-454) so a
    // Candidacy only stopped searches hold is taken over by the next search and
    // left out of the Candidates tab. Every signature and row is unchanged and
    // no runtime calls the helper directly, so no minimum moves.
    // The complete sending-summary read is a new web door. Existing workers
    // retain their contracts; the additive migration keeps the runtime floor.
    // Retained attribution adds worker-only retry doors. The new worker requires
    // this head; existing runtimes remain compatible, so the database floor stays.
    // Text ampersand normalization replaces an internal helper in place without
    // changing any door or row shape, so all runtime minimums stay unchanged.
    // Bounce acknowledgement accepts the separately proven send while preserving
    // its bounce link. Door signatures and rows remain compatible.
    // The readable-transcript reader accepts versions 2 and 3, but the database
    // still emits version 2 while that reader rolls out. Profile lookup and
    // identity indexes preserve the existing contracts, so every floor stays.
    // Pending day reconciliation preserves the existing worker signature and
    // outcomes; no runtime depends on a new door or row shape.
    // Completion identity repair adds no runtime door or state shape.
    // Initial reservation refinement preserves the existing helper contract.
    // Blank subjects require compatible readers and serializers before new
    // copy is written; both runtime minima and the ledger floor move together.
    // Forwarding adds read doors used by both runtimes and an explicit setup
    // overload. Older workers omit forwarding on paid orders, so both runtime
    // minimums and the ledger floor advance before new orders can be admitted.
    // Standalone Company creation adds a web door; existing worker and runtime contracts remain valid.
    // Company Brain claims add pinned reasoning effort and stored research v3.
    // Both runtimes require this contract; older builds must fail readiness.
    // A fresh prompt read after retirement preserves the existing claim shape.
    // Activating the reviewed v8 seed does not change the runtime contract.
    // Resolving reasoning after the claim preserves the existing wire contract.
    // The Exa chat foundation is additive: every door a deployed build calls
    // keeps its signature and shape as a wrapper or an in-place patch, so only
    // the head moves and every floor stays at the Company Brain revision. The
    // Candidates found-by doors are additive and read only by web: the new web
    // build needs them, so its minimum moves to their revision, while the
    // ledger floor and the worker stay at the Company Brain revision.
    // Chat prompt v24 changes the claim's schema_version to 6 and stores
    // question bundles and answers a deployed build cannot read, so the
    // worker, which calls the new progress overload, and the ledger floor move
    // to this revision. The web build calls no new door and reads the new
    // shapes, so against a database without them it still works: its own
    // minimum stays at the found-by revision.
    // The Exa scan revision is additive too. The worker that runs an Exa scan
    // calls the claim, settlement and dead-letter doors it completes, so the
    // worker minimum moves to it. The request door it completes is called by
    // web (Find more from the chat), and before it every Exa parent was
    // refused as unavailable, so the web build that offers Find more needs it
    // and its minimum moves too. The ledger floor stays put.
    // The protected attribute usage report adds two columns to a door only the
    // local worker-run audit script reads, so only the head moves.
    // The version requirement labels revision is a web-only read. The chat's
    // cards call it for every run, so the web minimum moves to it; no worker
    // door changed, so the worker minimum and the ledger floor stay put.
    // The imports-by-chat revision is a web-only read. The chat calls it for
    // every render, so the web minimum moves to it; no worker door changed, so
    // the worker minimum and the ledger floor stay put.
    // The judge evidence revision adds a nullable company description. The
    // worker that stores and reads it needs the column, so the worker minimum
    // moves to it. The read door only gains a trailing column its callers name
    // around, the snapshot door keeps its signature, and the near-miss re-rank
    // keeps its own, so no deployed build changes shape and the web minimum
    // stays. Judge prompt v3 follows in the same release and moves no minimum:
    // a worker that sends no profile text is read as absent evidence.
    // Chat prompt v25 is template only, in envelope 6 as v24 is. Like every
    // sourcing chat prompt it raises the ledger floor to its own revision, so
    // the head and the floor are this revision and only the web minimum, which
    // calls nothing new, stays behind.
    // The Slack card logo revision replaces a function with the same
    // signature and the same version-2 result, and adds a helper nothing
    // outside the database calls, so only the head moves.
    // Full regeneration adds an operator door and preserves worker result shapes;
    // existing runtimes understand its manual-refresh job, so no floor moves.
    // Operator launch recovery is additive; deployed runtimes retain their existing floor.
    // Bounce acknowledgement adds a table, a membership generation column and
    // two web-only doors. The new web build reads and calls them, so only the
    // web minimum moves; older runtimes never call them and the floor stays.
    // Readable transcript activation freezes version 3 for new Slack
    // submissions. Every runtime the floor admits was built after the version-3
    // reader (20261026182753) and renders it with the same composer, so only
    // the head moves.
    // The Slack card preview adds a web-only read door and a Submit overload
    // carrying logo removal. The original Submit signature remains a wrapper
    // and the frozen presentation and snapshot keep their shape, so older
    // runtimes stay served: only the web minimum moves, and the floor stays.
    // The once-per-call suppression revision replaces two web-only reads with
    // the same signatures and result shapes and raises the planner cost of two
    // normalisers, so only the head moves.
    // The page-scoped Candidates read replaces a web-only door in place with the
    // same signature, rows and counts, so only the head moves.
    // The persist chunk suppression revision replaces a function with the same
    // signature and result shape, so only the head moves.
    // The judgement batch budget replaces a function with the same signature
    // and the same result and adds an internal helper only the database calls,
    // so only the head moves.
    // Chat prompt v26 is template only, in envelope 6, and takes a smaller
    // input only for a turn pinned to it. A build that predates it reads the
    // row and sends the full input, which the template treats as not cut, so
    // only the head moves.
    // The sending reconciliation revision replaces function bodies and planner
    // settings behind unchanged signatures and result shapes and adds one index,
    // so only the head moves.
    // Dropping three unused Sourcing indexes changes no function, column or
    // grant, so only the head moves.
    // The Sourcing card profiles revision is a web-only read. The cards call
    // it for every page and the card details call it on open, so the web
    // minimum moves to it; nothing a deployed build calls changed shape, so the
    // worker minimum and the ledger floor stay put.
    // The pending duplicate review revision adds a web-only read the Sourcing
    // cards call for every page that holds an undecided duplicate, so the web
    // minimum moves to it. The results page keeps its signature and row shape
    // and only lists fewer rows, so the worker minimum and the ledger floor
    // stay put.
    // Display-only Slack fallbacks preserve the existing function contracts,
    // so this revision moves the head without raising a runtime floor.
    // The Company Brain claim reasoning settlement replaces the worker claim
    // with the same signature and row shape, so only the head moves.
    // The agent conversation storage revision adds four tables, web doors
    // nothing calls yet and a wider ai_runs tool-call check an older build
    // never reaches, so only the head moves; the web minimum moves when the
    // streaming route that calls the doors ships.
    // The agent tool read doors are new web-only functions that nothing calls
    // yet, so this revision moves the head without raising a runtime floor. The
    // web minimum moves when a web build first calls them.
    // The requester check revision changes what the worker's page claim does:
    // it settles a revoked requester's run failed, and a worker that predates
    // it keeps claiming pages for a Member who has lost access, so the worker
    // minimum moves to it. A worker that predates the new outcome still fails
    // closed, because the claim has already settled the run and its decoder
    // throws on the unknown answer. Web only reads the failure code, so its
    // minimum and the ledger floor stay put; a deployed web that has not
    // learned the code throws on a run that failed with it, which needs a
    // revocation and a claim inside the deploy window.
    // The agent turn runtime revision adds the fenced context door that the
    // streaming route calls on every turn, so the web minimum moves to it: a web
    // build that calls the door against an older database would fail every turn.
    // The worker minimum and the ledger floor stay put: no worker calls the new
    // door, and the prompt row it seeds is inactive.
    // The chat pilot revision adds the enrollment table and two web read doors
    // the chat routes call, so the web minimum moves to it. The worker minimum
    // and the ledger floor stay put: no worker reads the table, and an older
    // web build never reaches the doors.
    // The agent proposed actions revision adds the proposals table, one
    // nullable column and five web doors that the confirmation flow calls, and
    // recreates the settle door so a proposed call needs its proposal, so the
    // web minimum moves to it. The worker minimum and the ledger floor stay put:
    // no worker reads the table, and an older web build never produces a
    // proposed call.
    // The agent transcript retention revision adds the redaction door the
    // worker's daily sweep calls and three keys on every tool call the web reads
    // (redactedAt, checkedPersonIds and suppressedPersonIds), which its decoder
    // now requires, so both minimums move to it. The ledger floor stays put: no
    // deployed build calls the door or reads the keys.
    // The agent sourcing reads revision adds three web-only doors the agent
    // tool catalogue calls from the chat turn route, so the web minimum moves
    // to it. No worker calls them and an older web never did, so the worker
    // minimum and the ledger floor stay put.
    // The AI run cost revision adds door signatures that carry a priced cost
    // beside the existing ones. A worker or web build that prices calls the new
    // signatures, so each minimum moves to it. The ledger floor stays put: the
    // old signatures remain and an older build records every run unknown.
    // The agent job watches revision adds the watches table, the trigger on
    // sourcing_runs that notifies them and two web reads, and recreates the
    // settle door and the turn context read. The web minimum moves to it
    // because the chat routes call the reads. The worker minimum and the ledger
    // floor stay put: an older worker still writes run statuses correctly, and
    // the trigger tells the watches whichever build wrote the status.
    // The agent audit context revision adds the trigger that attributes a
    // tool call's or a confirmation's audit rows to its turn or proposal,
    // recreates the settle door so it names its proposal, and adds the turn
    // audit read. The web build is what opens that context, and a new web build
    // against a schema without the trigger would silently skip attribution, so
    // the web minimum moves to it and readiness fails closed there. The worker
    // minimum and the ledger floor stay put: no worker opens a context or calls
    // the settle door, and an older web build never opens one.
    // Interested reply alerts add a table and worker-only doors, and replace
    // the classification completion with the same signature and outcomes. The
    // new worker calls the doors, so its minimum follows the head; an older
    // worker never calls them, and a notification event it cannot route stays
    // pending for the new worker's sweep, so the web minimum and the ledger
    // floor stay.
    // The agent sourcing briefs revision adds the table that holds a Role's
    // search brief and the three doors that save and read it. Only the web build
    // calls them, and an older schema would fail a card answer at the click
    // instead of at readiness, so the web minimum moves to it. The worker
    // minimum and the ledger floor stay put: no worker reads or writes a brief.
    // The agent company lookup revision adds two nullable columns to the tool
    // call log and the two worker doors that admit a lookup to the search
    // provider and record its cost. The workflows build is what calls them, and
    // an older worker would answer a lookup route without the cap and the
    // dispatch record, so the worker minimum moves to it. The web minimum and
    // the ledger floor stay put: the web build reaches the doors only through the
    // workflows route, and an older web build never calls that route.
    // The agent chat prompt v2 revision seeds an inactive prompt row and nothing
    // else, so neither runtime minimum moves: no build reads the row until a
    // reviewed rollout activates it.
    // The hidden judgement verdicts revision adds a nullable column, a helper and
    // the web's read of a run's Hidden verdicts, and patches two bodies that
    // behave as before for every row but a judged Hidden one. The web build
    // calls the new read, so the web minimum moves to it. The worker minimum and
    // the ledger floor stay put: an older worker settles through the same
    // signature and simply keeps nothing extra.
    // The agent sourcing search revision adds two nullable columns, the web's door
    // that saves a search version from a brief and a wider tool-name check in the
    // settle door. The web build calls the door, so the web minimum moves to it.
    // The worker minimum and the ledger floor stay put: a worker never reads or
    // writes either column.
    // The agent chat prompt v3 revision seeds an inactive prompt row and nothing
    // else, so neither runtime minimum moves.
    // The agent pack review revision adds a decision context validator and
    // dispatcher branch that no deployed build writes, and a web-only read of a
    // pack's suppression. The web build writes version 5 and calls the read, so
    // the web minimum moves to it. The worker minimum and the ledger floor stay
    // put: nothing a worker runs touches either.
    // The agent sourcing find more revision adds two web-only reads (the thread
    // of a chat's search and the decisions made on it) and widens the settle
    // door's tool-name check once more. The web build calls the reads, so the
    // web minimum moves to it. The worker minimum and the ledger floor stay put:
    // a worker never calls either door.
    // The agent chat prompt v4 revision seeds an inactive prompt row and nothing
    // else, so neither runtime minimum moves.
    // The agent batch decision context revision narrows the version 5 validator
    // to pair view agent_batch with source agent_proposal. The web build writes
    // that view when the Member confirms an agent batch, so the web minimum moves
    // to it. The worker minimum and the ledger floor stay put: no worker writes a
    // decision.
    // The agent chat prompt v5 revision seeds an inactive prompt row and nothing
    // else, so neither runtime minimum moves.
    // The chat rollout revision adds a one-row table, replaces the pilot read
    // with the same signature and columns, and adds the operator switch and the
    // web's read of a Role's chat. The web build calls the new read, so the web
    // minimum moves to it. The worker minimum and the ledger floor stay put: no
    // worker reads any of it.
    // Archived system Instantly connections may retain their absent creator.
    // Only a revoked workspace row gains this shape; existing runtime reads and
    // writes keep their contracts, so the head alone advances.
    // The agent chat prompt v6 revision seeds an inactive prompt row and nothing
    // else, so neither runtime minimum moves.
    // The Role activation revision adds a web-only read and a web-only command
    // that activate a draft Role without a sourcing strategy. The chat's
    // confirm action in the web build calls them, so the web minimum moves to
    // it. The worker minimum and the ledger floor stay put: no worker calls
    // either door and nothing an older build reads or writes changes.
    // The agent chat prompt v7 revision seeds an inactive prompt row and nothing
    // else, so the head alone advances.
    // The agent chat prompt v8 revision does the same, and adds no door, so the
    // web minimum stays at the Role activation revision. The v9 and v10 revisions
    // are further inactive prompt rows, so again only the head moves.
    // The agent sourcing brief v2 revision lets the save door store a
    // schemaVersion 2 brief, which an older web build reads as unreadable, so the
    // web minimum moves to it. The worker never reads a brief, and the same
    // door signature keeps the ledger floor and the worker minimum.
    // The agent chat prompt v11 revision seeds one more inactive prompt row, so
    // again only the head moves.
    // Reply routing uses the new historical ownership door, so workers need
    // this revision. Existing SQL reply writers also enforce the guard; the
    // web contract and database minimum runtime floor remain compatible.
    // Client mailbox origin changes worker sync results and the web role reader;
    // both runtime minimums and the database floor move together.
    // Reply ownership holds add a conditional facet field consumed by the web
    // parser. Advance its minimum and the database floor; worker doors keep
    // their existing shape and the worker minimum stays at the origin revision.
    // Historical review adds a conditional inbox field that older strict web
    // readers reject. Advance the database floor with the web minimum; the
    // worker contract remains compatible at its existing minimum.
    // Shared mailbox capacity introduces the reply-budget refusal and ledger
    // reservation across outreach and Triage; both runtimes require the matching
    // contract before they can initiate or report a reply send.
    // Connection lifecycle, the reply-budget refusal, and fresh-health reader
    // fields require the matching web and worker runtimes.
    // Inbound admission adds an ignored result; both runtimes must understand
    // the restrictive privacy boundary before retaining client mailbox content.
    // Bounding historical ownership reads preserves every existing runtime contract.
    // Activating the reviewed chat prompt changes data and keeps the runtime floor.
    // Switching a decision adds a nullable column, two indexes and three web-only
    // doors, so the ledger floor and worker minimum stay put.
    // The candidate rejection reasons migration adds a web-only door, so the
    // ledger floor and worker minimum stay put again. An older web build keeps
    // rejecting through the wrappers it leaves.
    // Attributing late send callbacks by email id keeps every existing door's
    // shape, so the floor stays put; the worker reads the new lookup.
    // The autonomous sourcing foundation adds ten tables and two web-only doors,
    // so the ledger floor and worker minimum stay put; the web build calls the
    // doors, so its minimum moves.
    // The persona migration adds a table, a prompt seeded inactive and doors for
    // both runtimes: the web build reads the Searches section, and the worker
    // checks the prompt and writes the personas. It also replaces the cycle doors
    // with the same signatures and shapes. An older build never calls the new
    // doors and the prompt is inactive, so the ledger floor stays put, and both
    // runtime minimums move to this head.
    // The search migration adds columns, checks and doors for both runtimes and
    // replaces cycle doors with the same signatures and shapes. The worker calls
    // the new doors, and both readers learn two new stop reasons and the
    // searching status counts, which an older build would refuse. An older build
    // never calls the new doors, so the ledger floor stays put, and both runtime
    // minimums move to this head.
    // The judgement migration adds columns, checks and doors for the worker,
    // replaces cycle doors with the same signatures and shapes, and seeds the
    // judge prompt inactive. The worker calls the new doors, and both readers
    // learn three new stop reasons and the judging status, which an older build
    // would refuse. An older build never calls the new doors, so the ledger
    // floor stays put, and both runtime minimums move to this head.
    // The review migration adds a defaulted candidacy column, a nullable result
    // column, a wider result status check and five web doors over an empty
    // decision table. Only the web build calls the doors and reads the two new
    // result statuses, so the head and the web minimum move to this revision. No
    // worker build writes a decision or reads a result status it did not already
    // know, and an older build never calls the doors, so the worker minimum and
    // the ledger floor stay put.
    // The candidacy origin reads add three web-only doors that copy the
    // Candidates list, the candidate detail and the Ready pool reads with an
    // `origin` key. The older doors keep their shape, so deployed builds still
    // read them and the ledger floor stays. The new web build calls the new
    // doors, so its minimum moves; the worker calls none.
    // Activating the reviewed persona prompt changes data only: one lifecycle
    // timestamp on a row an earlier migration seeded inactive. No door, table,
    // column or grant changes and no build reads anything new, so the ledger
    // floor and both runtime minimums stay put and only the head moves.
    // Activating the reviewed judge prompt changes data only, like the persona
    // prompt's activation before it. Both runtimes already read the active
    // prompts through doors an earlier head added, and neither reads anything
    // new, so the ledger floor and both runtime minimums stay put and only the
    // head moves.
    // The target list adds a source table, helpers no runtime calls, one web-only
    // read door the new web build calls, and two worker doors replaced with their
    // signatures and result shapes unchanged. The worker behaves the same against
    // the earlier schema, so its minimum and the ledger floor stay put. The web
    // minimum moves because the new web build needs the read door.
    // The target list edits add nullable columns and checks no deployed writer can
    // violate (no runtime wrote either flag), one reason on a closed list, a helper
    // replaced with its signature and shape unchanged, a cycle claim that only
    // filters its lookup queue, and three web-only doors the new web build calls.
    // The worker behaves the same against the earlier schema, so its minimum and
    // the ledger floor stay put. The web minimum moves because the new web build
    // needs the doors.
    // The Role exclusion list adds a table, three web-only doors the new web build
    // calls, helpers no runtime calls, one reason on a closed list, and replaced
    // bodies that keep every signature, result shape and outcome set: the review
    // queue keeps its keys and lists fewer cards, and begin-lookup answers
    // not_found, which the worker already treats as handled. The worker behaves the
    // same against the earlier schema, so its minimum and the ledger floor stay
    // put. The web minimum moves because the new web build needs the doors.
    // The Member company check adds a web door the new web build calls, four worker
    // doors the new confirmation function calls, helpers no runtime calls, a value
    // on two closed group lists, and replaced bodies that keep every signature,
    // result shape and outcome set (the record door and the month spend also count
    // a lookup with no cycle, and the target list door lists a Role with no cycle).
    // The one loosened column is the lookup's cycle, the one new check binds a
    // column no deployed writer sets, and a member company exists only after the new
    // web build writes one, so the ledger floor stays put. Both runtime minimums move
    // because each runtime now calls a door that exists only from this revision.
    // The target company prompt migration changes data only: one prompt row
    // seeded inactive that no build reads. No door, table, column, check or grant
    // changes and no build reads anything new, so the ledger floor and both
    // runtime minimums stay at the member company head and only the head moves.
    // The target list build migration adds two web doors and eight worker doors and
    // the new web and worker builds call them, so both runtime minimums move to it;
    // an older web build would show no build and an older worker would never claim
    // the build event. Replaced bodies keep every signature, result shape and outcome
    // set, the one loosened column is the lookup's target (every row a deployed build
    // writes still has one), the new checks bind columns no deployed writer sets, and
    // no stored value becomes unreadable, so the ledger floor stays put.
    // Activating the reviewed target company prompt changes data only: one
    // lifecycle timestamp on a row an earlier migration seeded inactive. Both
    // runtimes already read that row through doors the build head added, and
    // neither reads anything new, so the ledger floor and both runtime minimums
    // stay at the build head and only the head moves.
    // The answer detail migration adds one worker door and one helper no runtime
    // calls, and one nullable column no deployed reader selects. A deployed worker
    // never calls the door and a deployed web build never reads the column, so the
    // ledger floor and the web minimum stay put. The new worker calls the door, so
    // only its minimum moves to this revision.
    // The reject sample adds a web read the new web build calls, two defaulted
    // columns on the immutable policy row, a nullable cycle column, three checks
    // that hold over every existing row (no deployed writer sets the marker), and
    // replaced bodies that keep every signature, result shape and outcome set:
    // the review queue keeps its keys and lists no drawn result, and the cycle
    // end doors also draw the sample. The only dropped function is a helper no
    // runtime calls. A deployed worker behaves the same against the earlier
    // schema, so its minimum and the ledger floor stay put. The web minimum moves
    // because the new web build needs the read.
    // The unreviewed rejection redaction adds one worker door and one helper no
    // runtime calls, and changes no table, column or existing body. A deployed
    // worker never calls the door and no web build reads what it writes, so the
    // ledger floor and the web minimum stay put. The new worker calls the door, so
    // only its minimum moves to this revision.
    // The learnings add six tables, two defaulted columns on the immutable policy
    // row that no deployed door lists or returns, a unique key that holds because
    // ids are already unique, two foreign keys on columns every deployed writer
    // leaves null, and two web doors. A deployed worker never calls the doors and
    // no deployed build reads the new tables, so the ledger floor and the worker
    // minimum stay put. The new web build calls the doors, so only its minimum
    // moves to this revision.
    // The learning agent prompt migration changes data only: one prompt row seeded
    // inactive that no build reads. No door, table, column, check or grant changes
    // and no build reads anything new, so the ledger floor and both runtime
    // minimums stay and only the head moves.
    // The learning runs add two tables, three defaulted columns on the immutable
    // policy row that no deployed door lists or returns, one check on a job type no
    // deployed build writes, bodies replaced or patched with every signature, result
    // shape and outcome kept (a deployed build's cycles and judgements take the
    // learnings version the database stamps and an old judge door still writes
    // null), and eight worker doors. No deployed build calls a door that is new and
    // nothing is dropped or tightened for one, so the ledger floor and the web
    // minimum stay put. The new worker calls the doors, so only its minimum moves to
    // this revision.
    // The approval learning adds four defaulted columns on the immutable policy row
    // that no deployed door lists or returns, a status reason the first Companies and
    // Role doors never return, a nullable column no deployed door reads, a plan that
    // only writes the new reason, a changed order and pin that keep every signature,
    // result shape and outcome, and three doors that wrap the first ones. The first
    // begin doors are unchanged and nothing is dropped or tightened, so the ledger
    // floor stays put. The new web build reads the second Companies door and the new
    // worker calls the second begin doors, so both minimums move to this revision.
    // The feedback prompts change data only: two prompt rows seeded inactive that no
    // build reads. No door, table, column, check or grant changes and no build reads
    // anything new, so the ledger floor and both runtime minimums stay and only the
    // head moves.
    // The advance adds three defaulted columns on the immutable policy row and two
    // nullable columns on the settings row that no deployed door lists or returns,
    // one body patched to clear the two new columns that keeps its signature, result
    // shape and outcomes, a share helper replaced with its signature and shape kept,
    // and five new doors. The first request door is unchanged, so a deployed web
    // build still starts a cycle, and nothing is dropped or tightened, so the ledger
    // floor stays put. The new web build reads the advance door, requests a cycle
    // through the second door and resumes, and the new worker calls the cron's two
    // doors, so both minimums move to this revision.
    // The Role Brain suggestions add three tables, one defaulted column on the
    // immutable policy row that no deployed door lists or returns, a function nothing
    // deployed calls, and three new doors. Nothing is dropped, renamed, re-signed or
    // tightened, so the ledger floor stays put. The new web build reads and resolves
    // through two of the doors and the new worker calls the sweep, so both minimums
    // move to this revision.
    // The activity adds four helpers and two web doors and touches no table, column,
    // constraint or existing function, so nothing a deployed build calls changes and
    // the ledger floor stays put. A deployed web build reads the effective cap through
    // the unchanged Role door; only the new web build calls the two new doors, so the
    // web minimum moves to this revision. The worker calls neither, so its minimum
    // stays at the Role Brain suggestions.
    // The market company tracking adds three tables, seven defaulted columns on the
    // immutable policy row that no deployed door lists or returns, eight functions
    // nothing deployed calls, and replaces three bodies (the lookup record door, the
    // target list merge and the switch) with their signatures, result shapes and
    // outcomes kept. The tracking they gain never raises and writes only the new
    // tables, so a deployed web or worker build that reaches them is served as before.
    // No build calls anything new yet, so the ledger floor and both runtime minimums
    // stay and only the head moves.
    // The market headcount backfill adds three tables, one defaulted column on the
    // immutable policy row and four on the market table that no deployed door lists,
    // returns or writes, a status check that only gains a value, a job shape check on a
    // job type no deployed build creates, and thirteen functions nothing deployed calls.
    // Nothing is dropped, renamed, re-signed or tightened for a deployed writer, and a
    // deployed worker never claims the new event because its own registry lacks it, so
    // the ledger floor stays. No web or worker code calls the new doors yet, so both
    // runtime minimums stay too and only the head moves; the function that calls the
    // worker doors raises the worker minimum when it ships.
    // The function that calls them ships now, and a worker that claims
    // `backfill-market-headcount-v1` calls the claim, admit, record, settle, release,
    // complete, dead letter and queue doors, which exist from that migration on, so
    // only the worker minimum moves to it: a database older than that head would fail
    // the worker's readiness instead of the first company's claim. The web build calls
    // none of them, so its minimum stays. The ledger floor stays too: no door, column
    // or check a deployed build uses was dropped, re-signed or tightened, so a build
    // older than this one is still served by the newer database, and raising the floor
    // would have refused it for nothing. No migration is added, so the head stays.
    // The market company snapshots add one table, four nullable or defaulted columns on
    // the run row that every deployed door that inserts a run row leaves out of its
    // column list, a nullable column and a widened provider check on the headcount
    // points that the Crustdata doors still satisfy, a job shape check and a unique
    // index that bind only a job type no deployed build creates, and nine functions
    // nothing deployed calls. Nothing is dropped, renamed, re-signed or tightened for a
    // deployed writer, and a deployed worker never claims the new event because its own
    // registry lacks it, so the ledger floor and the web minimum stay and only the head
    // moves. The functions that call them ship now: the daily one calls the queue door,
    // and a worker that claims `refresh-market-company-v1` calls the claim, begin,
    // complete, fail and dead letter doors, which exist from that migration on, so
    // only the worker minimum moves to it. A database older than that head would fail
    // the worker's readiness instead of the first company's claim. The web build calls
    // none of them, so its minimum stays, and so does the ledger floor: no door,
    // column or check a deployed build uses was dropped, re-signed or tightened.
    // The market signals add two tables, a policy column with a default and a shape
    // check that no deployed reader selects by name, three nullable columns on the market
    // companies, and seven functions nothing deployed calls. The openness check on the
    // market companies widens from two columns null together to four, and no deployed
    // build writes an openness column (the dormancy pass only reads the score), so no
    // row a deployed writer can produce is refused. Nothing is dropped, renamed,
    // re-signed or tightened for a deployed writer, so the ledger floor and the web
    // minimum stay. The function that calls the two new doors ships now: a worker that
    // runs the daily recompute or the recompute after a recorded snapshot calls them,
    // and they exist from that migration on, so only the worker minimum moves to it. A
    // database older than that head would fail the worker's readiness instead of the
    // first company's recompute. The web build calls neither door, so its minimum stays.
    // The market news research prompt migration changes data only: one prompt row seeded
    // inactive that no build reads, because every reader takes only an active row and no
    // door, table, column, check or grant changes. No build reads anything new, so the
    // ledger floor and both runtime minimums stay, the worker minimum on the market
    // signals head, and only the head moves.
    // The market news research migration adds two tables, four defaulted policy columns, four
    // defaulted or nullable run row columns, two nullable market company columns, a job shape
    // check that constrains only a job type no deployed writer writes, and twenty-one functions
    // nothing deployed calls. Every table a deployed door writes keeps accepting what it wrote
    // (each door lists its own columns), nothing is dropped, renamed, re-signed or tightened for
    // a deployed writer, and a deployed build reads none of the new objects, so the ledger floor,
    // the web minimum and the runtime floor stay. The worker now calls ten doors that exist only
    // from this migration on: a worker that runs the daily news queue or a research task calls
    // them, and a database older than this head would fail the worker's readiness instead of the
    // first task's claim. Only the worker minimum moves, to this head, and the web build calls
    // none of them.
    // Activating the reviewed market news research prompt changes data only: one lifecycle
    // timestamp on a row an earlier migration seeded inactive. The worker reads that row through
    // doors the news head added and the web build reads nothing new, so the ledger floor and both
    // runtime minimums stay, the worker minimum on the news head, and only the head moves.
    // Activating the reviewed feedback prompts changes data only: it retires version 1 of the
    // persona and target company prompts and activates version 2, rows the approval learning and
    // feedback prompt heads seeded or activated earlier. Both minimum builds already call the
    // second begin and read doors that read the active version, a worker at the news head
    // included, and no function, table or grant changes, so the ledger floor and both runtime
    // minimums stay and only the head moves.
    // Activating the reviewed learning prompt changes data only: one lifecycle timestamp on
    // the row the learning prompt migration seeded inactive. Both minimum builds carry the
    // code that handles a run. The worker at the news head has the cron step that calls the
    // enqueue door and the function and repository that call the claim, begin, record,
    // complete, fail and dead-letter doors, all of which the learning runs head added below
    // that minimum, and it takes the adapter from the OpenAI key alone. The web build at the
    // activity head reads what a run leaves behind: agent versions and agent lines on the
    // learnings page, learning runs and their costs in the activity read, and the
    // waiting_for_learning answer of the start doors. A worker that predates the function
    // never calls the enqueue door, so no run is queued for it.
    // One case is not covered by a build at the minimum. Its begin reader refuses a
    // decision's target company name of more than 200 code points, which the table allows up
    // to 300 and the begin door sends as stored; the reader was widened afterwards. If the
    // migration is applied before the new worker is deployed, a run that holds such a name
    // is interrupted and charged its reserve with no provider call, and its Role backs off
    // for 6 hours. The release order, migrations and then runtimes, keeps that window short,
    // and raising the worker minimum would only turn it into a readiness failure for a case
    // that needs a long company name. No function, table, column, check or grant changes and
    // nothing is dropped, renamed, re-signed or tightened for a deployed writer, so the
    // ledger floor and both runtime minimums stay and only the head moves.
    // The market group changes no door a deployed build calls by a shape it reads. The claim
    // that opens a cycle, the cycle blocker, the exhaustion check, the signals apply door and the
    // search dispatch door keep their signatures, result shapes and outcomes, and the order
    // helper returns the same two columns. A market company a claim adds is a queued target with
    // a market source, a group every decoder of the Companies list and the review card already
    // knew. The four policy numbers, the stamp on a market company and the snapshot on a search
    // are defaulted or nullable columns no deployed door lists or returns, and the eight helpers
    // are called by nothing deployed. A deployed worker at its minimum therefore runs every
    // cycle as it did, the new claim adding companies it reads like any other, and neither
    // runtime calls a door that exists only here, so the ledger floor and both runtime minimums
    // stay and only the head moves.
    // The market signal reads add four web doors, three that read the signals and one that sets
    // a company's listing day, so the new web build calls doors that exist only here and its
    // minimum moves to this revision: an older database fails its readiness, not a Member's
    // click. No existing read door changes a key. The worker keeps its minimum because every
    // object it calls keeps its signature, result shape and outcomes: the news record door is
    // replaced in the same migration by a body that writes the new listing origin with the day,
    // the signals apply door is replaced by a body that also stamps when it evaluated a company,
    // and no worker or other runtime writes a listing day any other way (no runtime holds a table
    // privilege, and the record door is the only door that ever wrote one), so the origin check
    // that pairs the day with its source is satisfied by every write a worker at its minimum can
    // make. The input fingerprint keeps its text shape and now covers the origin, so an apply
    // that a worker read before the migration is answered stale once, and the worker reads again
    // as it does for any input that moved. The check it replaces is tightened, because a day
    // without an origin is now refused, but every row that exists satisfies it (every day was a
    // news day and is backfilled) and no deployed writer can store a day without one, so the
    // ledger floor stays. The evaluation stamp is a nullable column no deployed door lists.
    // The policy changes add a table, two triggers on it and the function of one, four helpers, an
    // operator door and an operator read that no runtime role can run, and one web read that no deployed build calls,
    // so neither runtime depends on the revision yet and the ledger floor and both runtime
    // minimums stay and only the head moves. The web minimum moves with the build that calls the
    // read. The current policy function keeps its signature and its row, and only raises when a
    // change row has no version row, a state no deployed build can reach because nothing but the
    // operator door and a restore writes a change row. Nothing is dropped, renamed, re-signed or
    // tightened for a deployed writer.
    // The remaining limits add a defaulted column to the policy table, make the sweep's
    // low approval rule read it where it wrote a literal 2, and lower two operator limits that
    // only the operator doors read. The sweep's function keeps its signature and its result, no
    // deployed build reads the new column (the one web read of the settings has no caller yet), and every
    // stored version reads 2, the number the sweep always used, so the ledger floor and both
    // runtime minimums stay and only the head moves. The web banner copy no longer states a
    // number, so no read door gains a key.
    // The Beta home's current settings panel is the first caller of the web read of the policy,
    // and it reads the settings document by exact keys, so it needs the revision whose document
    // holds all 37: the read exists from the policy changes (20261124031110), and the remaining
    // limits added the setting low_approval_cycle_count to the document, so a build that decodes
    // 37 keys fails closed against a database one revision behind. The web minimum moves to that
    // revision, which is also the head, so an older database fails the web build's readiness and
    // not a Member's page. There is no new migration: the head, the worker minimum (no worker
    // calls the read) and the ledger floor (no object an older build uses changes) stay.
    // The review metrics add one web read and one helper that no runtime role can run, and no
    // table, column, constraint or existing function is touched, so nothing is dropped, renamed,
    // re-signed or tightened for a deployed writer and no existing read gains a key: the ledger
    // floor stays. No worker calls the read, so the worker minimum stays. The Role Metrics tab
    // and the cross-Role page call the read and decode it by exact keys, so the web minimum
    // moves to the revision that adds it, which is also the head: an older database fails the
    // web build's readiness and not a Member's page.
    // The outcome metrics add one web read and six helpers that no runtime role can run (one of
    // them a stub PRO-662 fills), and no table, column, constraint or existing function is
    // touched, so the ledger floor stays and no existing read gains a key. No worker calls the
    // read, so the worker minimum stays. The two Metrics pages call the read beside the review
    // metrics read and decode it by exact keys, so the web minimum moves to the revision that
    // adds it, which is also the head.
    // The judge replay adds three tables, a check on a job type no deployed build writes, eight
    // doors and ten helpers, and replaces one helper (the outcome metrics' replay spend, a stub
    // that answered zeros) with the same signature and result shape, so nothing is dropped,
    // renamed, re-signed or tightened for a deployed writer and no existing read gains a key:
    // the ledger floor stays. The two operator doors are run by a script that is not a runtime.
    // The six worker doors exist only in this revision and only the new replay worker calls
    // them, so an older database must fail that worker's readiness and not a replay: the worker
    // minimum moves to this revision, which is also the head. No web build calls anything new,
    // and the web minimum stays at the outcome metrics revision whose door it decodes.
    // The learning replay adds one table, new nullable or defaulted columns on the replay row and a widened
    // kind check and stop reason check, one operator door, three worker doors and six helpers, and
    // replaces four door bodies and one helper (the replay spend) with the same signatures and result
    // shapes. Nothing is dropped, renamed, re-signed or tightened for a deployed writer: no deployed
    // build writes a learning replay, the only new outcomes of a replaced door are reached by that kind,
    // and only the new operator door creates one. The report door gains one key inside its replay
    // document, which the operator script decodes and no deployed runtime reads, so the ledger floor
    // stays. The three worker doors exist only in this revision and only the replay worker that
    // learns calls them, so an older database must fail that worker's readiness and not a replay: the
    // worker minimum moves to this revision, which is also the head. No web build calls anything new,
    // and the web minimum stays at the outcome metrics revision whose door it decodes.
    // The cal.com connection migration adds tables and new doors only, so the
    // ledger floor stays put; both runtimes call its doors, so both minimums move.
    // Receiving cal.com bookings adds a table and worker-only doors and lets the
    // shared webhook claim admit calcom, so the floor stays put and only the worker minimum moves.
    // Personal booking links add a table, a trigger and helpers and replace three
    // doors with the same signatures and shapes, so the floor and both minimums stay put.
    // 20261126214100 adds the booking alert, task and review doors the web Candidates
    // tab, the Company booking card and the booking alert worker call, so both
    // minimums move to it.
    // 20261126214200 adds the not-booked task sweep the worker calls and a task type the
    // web reads through load_operator_task_page, whose reader skips kinds it cannot name,
    // while load_operator_tasks keeps it from older builds, so only the worker minimum moves.
    // The company stage adds three tables, nine worker doors, two web doors, a third target list door
    // and sixteen helpers, and replaces a score of bodies with the same signatures and shapes. The
    // changes a deployed build could meet are new values from doors it calls: the cycle start gate
    // saying client_stage_unknown, the target list showing five new status reasons, and the new quick
    // pick company_too_strong in the documents of five doors that return decisions (the judgement
    // batch, the learning attempt, the Learnings read, the review queue and the Role Brain
    // suggestions), whose readers refuse a pick they do not know. Each such door is renamed to a
    // new-build name and the old name is a wrapper that reads the code as the nearest one the old build
    // knows, wrong_company_type for the pick, and the first target list doors leave the reasons out,
    // so the ledger floor stays. The new web build calls the Company stage doors and the third list door, and the
    // new worker calls the lookup doors and the doors the wrappers now hold under a new name, so each
    // must fail readiness against a database without them: both minimums move to this revision,
    // which is also the head.
    // The Role Brain seniority band adds a nullable column with a check, one helper and three web
    // doors (the edit with a band, the approval read with the band and the home read with the
    // band readiness), and replaces the weekly diff door and the switch with the same signatures
    // and result shapes. Nothing is dropped, renamed, re-signed or tightened for a deployed
    // writer: the edit door a deployed build calls becomes a wrapper that carries the band of the
    // version being edited, the approval and home reads a deployed build calls are untouched
    // because it decodes exact keys and a closed readiness set, and the diff door keeps all its
    // outcomes. The one thing a deployed web build can meet is the switch's new refusal, which
    // it does not know and shows as unavailable, which fails closed and only for a Role that has
    // no band, so the ledger floor stays. The new web build calls the three version-2 doors, so
    // an older database must fail its readiness and not a Member's click: the web minimum moves
    // to this revision. No worker calls any of it, so the worker minimum stays at the company stage
    // revision.
    // The band gates add no table, column, function or grant: the cycle gate, the build gate, the advance
    // state, the cron's visit and one check gain the answer seniority_band_missing, which the Role page,
    // the start request, the cron's visit, the Refresh blocker and a finished build's stored outcome can
    // now carry. The doors a deployed build calls keep their names as the wrappers the company stage left
    // there, and each now reads the new code as company_brain_missing, the nearest refusal that build
    // knows, as it reads client_stage_unknown. The one door still answering it as it is, the Refresh
    // request, is rejected by a deployed build's strict reader and shown as unavailable, which fails
    // closed. Nothing a deployed build writes stops being valid, so the ledger floor stays. The new web
    // and worker builds map the answer and assume a database that applies the gate, so both minimums
    // move to this revision.
    // The persona band door adds one function, begin_autonomous_sourcing_persona_v3, which wraps the
    // version-2 door and returns its columns and the band of the cycle's pinned Role Brain version. No
    // table, column or door a deployed build calls changes, so the ledger floor stays. The new worker
    // calls the new door and the web build does not, so only the worker minimum moves, to this
    // revision.
    // The judge band adds nullable seniority_level and seniority_fit columns to the judgements, a bounded
    // check that passes the fit, and four doors wrapping the ones a deployed build calls: the judgement
    // batch begin, its settle, the replay's begin and the review queue read. Every old door keeps its
    // signature and shape and writes nulls, so the ledger floor stays. The new worker calls three of the
    // new doors and the new web build one, so both minimums move to this revision, which is also the head.
    // LinkedIn Members adds versioned web read doors; legacy readers and the
    // worker contract remain compatible, so only the web minimum and maximum move.
    // Polling transport adds worker-only fenced doors; the web minimum and
    // ledger floor remain compatible while the worker requires those doors.
    // The delivery ledger adds worker-only bookkeeping doors with no send permit;
    // its worker minimum moves while the web and ledger floor remain compatible.
    // Local control doors add web and worker contracts; existing parent
    // signatures and restrictive rollback retain the ledger runtime floor.
    // Remote control execution adds worker claim/record doors and web read and
    // Resume doors; both runtimes call them, so both minimums move, while the
    // additive tables and same-shape subject registration keep the ledger floor.
    // Sender incident Tasks add web-only read, dismiss/restore and owner doors;
    // the worker's health settlement keeps its signature and only gains an
    // internal trigger, so the web minimum moves while the worker minimum and
    // ledger floor stay.
    // LinkedIn reply capture adds a channel key to every Triage inbox and
    // thread document, a review count to counts and badge, and reply facts to
    // Members; strict older web readers would refuse them, and the worker now
    // calls the reducer door, so the ledger floor and both minimums move.
    // LinkedIn Triage replies add web request/read doors and worker claim,
    // dispatch, record, sweep and poll doors; both runtimes call them, so both
    // minimums move, while the additive table and the same-signature inbox
    // settlement keep the ledger floor.
    // The web build calls the new reject and switch doors, so its minimum moves.
    // LinkedIn delivery authority retires the three-argument Triage reply mark:
    // it now always answers stale because only the credential-bound overload
    // can spend the message budget. An older worker would leave every reply
    // unsent, so the ledger floor rises to it and a pre-450 build fails
    // readiness instead; the web minimum follows the floor.
    // LinkedIn delivery dispatch adds worker-only claim, admit, mark, record
    // and observation doors, so only the worker minimum moves while the ledger
    // floor stays at the authority migration.
    // The company workspace link adds one operator-only door that no runtime
    // role calls, so every runtime minimum stays where it was.
    // Landing intake adds both runtime doors. Older deployments keep reading the additive schema.
    // The persona mode adds defaulted columns, widened checks and replaced
    // helpers of the same signature, which a deployed worker never notices, and
    // two web doors: the move to role personas and the read of a Role's mode.
    // The web build calls both and decodes the policy document by exact keys,
    // which now include the eighteen new settings, so only the web minimum moves
    // and the ledger floor stays where it was.
    // The brief snapshot adds a table, a nullable cycle column whose check every
    // existing cycle meets, and three worker doors that nothing calls yet, so
    // only the head moves and every minimum stays where it was.
    // The Role persona store adds five tables, helpers and four doors that nothing calls yet, so
    // only the head moves and every minimum stays where it was.
    // The persona writer adds defaulted columns to the store's run table, widened checks and two
    // spend helpers replaced with the same signature and shape, which a deployed build never
    // notices, and seven doors only the new write-autonomous-sourcing-personas-v1 function calls.
    // An older worker has no such function, so the worker's minimum cannot be left behind a
    // database that the function's doors are missing from, while the web build calls nothing of
    // it: only the head and the worker minimum move, and the ledger floor stays where it was.
    // The Member persona edits add one table, a check no row breaks, a trigger function that allows one
    // more transition and doors nothing calls yet, so only the head moves and every minimum, the
    // worker's included, stays where it was.
    // The persona search plan adds three tables, two nullable cycle columns, helpers, one replaced
    // helper with the same signature and shape and two worker doors nothing calls yet, so only the
    // head moves and every minimum stays where it was.
    // Running the persona searches adds nullable columns, relaxes two result columns to nullable,
    // adds helpers, replaces one helper with the same signature and shape and adds four worker doors
    // nothing calls yet, so only the head moves and every minimum stays where it was.
    // The persona upkeep adds nullable columns to the persona row, two tables, helpers, a trigger on
    // persona searches, one replaced load door with the same signature and one more key, and three
    // doors. The persona writer's step calls the feedback door, which an older database does not
    // have, so the worker's minimum moves with the head; the plan's load door has no deployed
    // caller and the web's stats door none yet, so the web minimum and the ledger floor stay where
    // they were.
    // The persona round adds a check on a job type nothing writes yet, two helpers and eight doors:
    // seven for the worker and one panel read for the web. The worker's new function calls the
    // worker's doors, which an older database does not have, so the worker's minimum moves with the
    // head. The panel read has no caller yet, so the web minimum and the ledger floor stay where
    // they were.
    // The automatic start adds a table, two helpers and six doors: four for the worker's new sweep
    // and two for the web, the Member's start command and the read of a Role's start state. The
    // sweep calls doors an older database does not have, and the web's start command does too, so
    // both minimums move with the head. An older build calls nothing that exists only here, so the
    // ledger floor stays where the previous head left it.
    // The fit judge adds nullable columns to the judgements, replaced checks that keep every existing
    // row valid, helpers, a replaced spend helper with the same signature and shape, an inactive
    // prompt and seven worker doors: the six of the judge stage and a redaction door that wraps the
    // one a deployed worker calls. The worker's round calls those doors, which an older database
    // does not have, so the worker's minimum moves with the head. The web calls nothing new, so the
    // web minimum stays, and an older build neither calls nor reads anything new, so the ledger floor
    // stays where the previous head left it.
    // The next round rules add five nullable columns to the settings, an index, a trigger that
    // refuses a cycle row only while a Member's pause is on, ten helpers, three worker doors for
    // the persona sweep and seven web doors, and replace the cycle gate whole with the same
    // signature and shape. The sweep calls the worker's doors, and the web calls the pause,
    // Resume, extra round, target, summary, advance and week rule doors, none of which an older
    // database has, so both minimums move with the head. An older build calls nothing that exists
    // only here and reads nothing it cannot read, so the ledger floor stays where the previous
    // head left it.
    // The willingness read adds a table, two nullable cycle columns, two triggers, fourteen helpers,
    // five worker doors, a redaction door that wraps the fit judge's and one web read, and replaces
    // the cycle spend and the in-flight reserve whole with the same signatures and shapes. The
    // worker calls the doors and the new redaction door, which an older database lacks, so its
    // minimum moves with the head. No web code calls the read yet, so the web minimum stays, and an
    // older build calls nothing that exists only here and reads nothing it cannot read, so the
    // ledger floor stays where the previous head left it.
    // One-click review decisions add an undo kind to the review decisions, two web doors, a chain
    // guard, an answer-only learning attempt for the worker and an answer-only replay for the
    // operator, and replace seven readers whole. The web calls the two doors and its queue parser
    // drops an undo entry, an older web build would fail to parse a decision list that holds one, and
    // an older worker calls a learning door that refuses an undo head, so both minimums move with the
    // head. The ledger floor moves with them: an older build fails readiness instead of a click.
    // The fit judge replay adds nullable columns, widened checks and doors only the operator CLI and
    // the worker's replay function call, and replaces one helper with the same signature and shape. Only
    // the worker depends on it, so the worker minimum moves with the head. The ledger floor and the web
    // minimum stay at the previous head: no web build calls anything new, and an older worker never
    // reaches the replay's event.
    // The role review queue adds one web read and two helpers, no table or column, and nothing calls
    // the read yet: the queue screen that does moves the web minimum with it. A build that does not
    // know the door is unaffected, so only the head moves and every floor stays where it was.
    // The persona lessons add a nullable column and a trigger on the learning lines, two defaulted
    // counts, four worker doors and helpers granted to no role, and seed the second learning prompt
    // inactive. Nothing deployed lists the new columns or calls the new doors, so the ledger floor
    // and the web minimum stay at the previous head. The worker calls the two learning doors, the
    // fit judge's examples door and the writer's lesson door, which an older database lacks, so its
    // minimum moves with the head.
    // Client connect invitations add a table and three web-only doors. The
    // ledger floor stays where it was because the migration is additive, and
    // only the web minimum moves, so an older database fails readiness
    // instead of at the Member's click or the client's link.
    // MCP OAuth adds four tables and worker-only doors. The ledger floor and
    // the web minimum stay, and only the worker minimum moves, so an older
    // database fails the connector worker's readiness instead of an assistant's
    // token request.
    // Client connect consent adds two tables, a composite foreign key from the
    // grants and three web-only doors. The ledger floor and the worker minimum
    // stay, and only the web minimum moves, so an older database fails the web
    // build's readiness instead of the client's Allow click.
    // The MCP endpoint call log and its worker-only doors replace the token
    // door so an inactive connection stops authenticating. The web minimum and
    // the ledger floor stay, and only the worker minimum moves, so an older
    // database fails the connector worker's readiness instead of an
    // assistant's tool call.
    // Connection controls add three web-only Member doors and two nullable
    // columns, and replace the grant revocation helper under the same
    // signature. The ledger floor and the worker minimum stay, and only the web
    // minimum moves, so an older database fails the web build's readiness
    // instead of a Member's disconnect click.
    // Context items add five tables and one worker-only door that nothing
    // calls yet, plus an internal splitter. The web minimum and the ledger
    // floor stay, and only the worker minimum moves, so an older database
    // fails the connector worker's readiness instead of an assistant's
    // submission.
    // Context requests add three tables, a worker sweep door, and doors the
    // MCP tools and Role screen will call. The replaced accept, status and
    // connection read doors keep their signature and shape, so only the worker
    // minimum moves, and an older database fails the worker's readiness
    // instead of its first sweep.
    // Sync tools re-sign the item door and add keys to the open-asks and
    // Member connection reads. Both runtimes' readers require the new shape,
    // and no released build ever called the old shapes, so the ledger floor
    // stays and the web and worker minimums move with the head.
    // The manual path adds a worker import the sweep calls and Member doors
    // nothing calls yet, so only the worker minimum moves. The segment text
    // column only loosens, and no released build reads a redacted item.
    // The Brain store adds tables and doors nothing calls yet, so only the head moves and
    // both runtime minimums and the ledger floor stay.
    // Context item extraction adds worker doors the extraction function calls and a Member retry
    // door nothing calls yet, so the head and the worker minimum move together: an older database
    // fails the worker's readiness instead of its first extraction. The web minimum and the
    // ledger floor stay.
    // The Company Brain build adds worker doors the build function calls and a Member door nothing
    // calls yet, so the head and the worker minimum move together again: an older database fails
    // the worker's readiness instead of its first build. The web minimum and the ledger floor stay.
    // The Role Brain build replaces doors the build function calls and adds a settle door that carries
    // the seniority band, and the worker parses the Role answers, so the head and the worker minimum
    // move together once more. The old settle signature stays as a wrapper, so no deployed caller
    // loses an object: the web minimum and the ledger floor stay.
    // Context retention adds worker doors the redaction function calls and a Member door nothing
    // calls yet, and replaces doors with the same signatures and answers, so the head and the worker
    // minimum move together: an older database fails the worker's readiness instead of the first
    // tick of the job. The web minimum and the ledger floor stay.
    // Context follow-ups add worker doors the build function calls and Member doors nothing calls
    // yet, and the open-ask read gains a key an older worker's exact-key reader would refuse, so the
    // head and the worker minimum move together. The web minimum and the ledger floor stay.
    // The talent intelligence foundation raises the head alone: new tables and doors no deployed
    // runtime calls.
    // The talent role brief adds a table and doors no deployed runtime calls, so only the head moves.
    // Direct and peer company tracking adds tables, columns and doors that no deployed runtime calls,
    // and two replaced bodies keep their signatures, so only the head moves.
    // Market refresh runs: the daily refresh cron now opens the scheduled run and the news cron reads
    // the active run through worker doors that exist only from this migration, so the worker minimum
    // moves with the head. No web build calls the new web doors yet and every database change is
    // additive, so the ledger floor and the web minimum stay.
    // News signal kinds: the worker now reads the market rules in force, twelve fades with the two
    // talent intelligence ones merged in, and sends the function of an arrival to the record door,
    // both of which exist only from this migration. The review metrics door returns fourteen signal
    // rows, and a deployed web build refuses any other count, and a news signal of the two new kinds
    // is a kind a deployed web or worker reader rejects. Both runtimes depend on this revision, so the
    // ledger floor, the runtime minimum, the web minimum and the worker minimum all move to it.
    // Company enrichment: the monthly enrichment cron reads and writes through five worker doors that
    // exist only from this migration, so the worker minimum moves with the head. The new tables, the four
    // defaulted policy columns and the replaced limits body are additive and no deployed web build
    // reads them, so the ledger floor, the runtime minimum and the web minimum stay at the news signal
    // kinds revision.
    // Career facts: the derive cron and the hourly sweep read and write through five worker doors that
    // exist only from this migration, so the worker minimum moves with the head. The two tables, the helpers
    // and the trigger that follows a snapshot's redaction are additive and no deployed web build reads
    // them, so the ledger floor, the runtime minimum and the web minimum stay at that revision.
    // Data signal kinds: the read door gains a result column and the apply door takes the derivation of schema
    // 2, so a worker built before this migration can neither read nor apply. A web build before this release
    // reads a market signal that carries a function and the sixteen metrics rows as a shape it refuses. Both
    // runtimes depend on this revision, so the ledger floor, the runtime minimum, the web minimum and the
    // worker minimum all move to it, as they did for the news signal kinds. The twelve defaulted policy
    // columns, the wider checks and the rebuilt open rule key are additive.
    // Company as of: three defaulted policy columns and a worker door that reads stored figures and that nothing
    // calls yet, so the head moves and every floor stays at the data signal kinds' revision; the change that
    // first calls the door moves nothing further unless it needs the door.
    // Tenure baselines: the weekly compute cron claims, writes and reads through three worker doors that exist
    // only from this migration, so the worker minimum moves with the head. The six defaulted policy columns,
    // the table and the replaced limits body are additive and no deployed web build reads them, so the ledger
    // floor, the runtime minimum and the web minimum stay.
    // Profile refresh: the hourly function claims, begins and records through six worker doors that exist only
    // from this migration, so the worker minimum moves with the head. The two web doors have no caller yet, and
    // the five defaulted policy columns, the three tables and the replaced limits body are additive, so the
    // ledger floor, the runtime minimum and the web minimum stay.
    // Outcome events: the cron projects through two worker doors that exist only from this migration, so the
    // worker minimum moves with the head. The two tables, the guard trigger and the helpers are additive and no
    // web build calls or reads them, so the ledger floor, the runtime minimum and the web minimum stay.
    // Role openness: the Beta company page reads a web door that exists only from this migration, so the web
    // minimum moves with the head and an older database fails readiness instead of the page. No worker code
    // calls the two worker doors yet, so the worker minimum stays, and the ledger floor stays because an older
    // build never calls a door that exists only here.
    // Role studies: the worker calls nine new doors and the company as of door to sample a Role's current
    // holders, so the worker minimum moves with the head. The two web doors have no caller yet, and the ten
    // defaulted policy columns, the four tables and the replaced limits body are additive, so the web minimum
    // and the ledger floor stay.
    // Outcome stats: the sweep records each Role's kind through two worker doors that exist only from this
    // migration, so the worker minimum moves with the head. The four web doors have no caller yet, and the two
    // defaulted policy columns, the table, the two indexes and the replaced limits body are additive, so the web
    // minimum and the ledger floor stay.
    // Talent pool: the cron calls the refresh door that exists only from this migration, so the worker minimum
    // moves with the head. The two Member doors have no caller yet, and the three defaulted policy columns, the
    // two tables, the complaint index, the helpers and the replaced limits and redaction bodies are additive, so
    // the web minimum and the ledger floor stay.
    // Target ranking: the sweep and the ranking function call doors that exist only from this migration, and the
    // ranking reads the openness door for the first time, so the worker minimum moves with the head. The three
    // Member doors have no caller yet, and the eleven defaulted policy columns, the four tables, the outcome
    // index, the helpers and the replaced limits body and study companies read are additive, so the web
    // minimum and the ledger floor stay.
    // Both runtimes need the waitlist migration for the smaller payload and the worker's new claim
    // signature. The stored floor stays in place because older workers only claim full search briefs.
    // Compensation adds tables, two nullable policy columns, triggers and new doors for both
    // runtimes, and replaces nothing a deployed build calls, so both minimums move with the head.
    // The estimator's new event is claimed only by workers whose registry lists it, so an older
    // worker leaves it pending and the ledger floor stays where it was.
    // Release admission replaces its two outreach checks, and the email release rewrites its body to read
    // the same policy in one call, with the same signatures, results, owner and grants. No runtime calls
    // anything new, so both runtime minimums and the ledger floor stay.
    // Released mailboxes: the Company register read gains a trailing release time that the web
    // repository always selects, so the web minimum moves with the head and an older database fails
    // readiness instead of the Company page. A deployed web build selects the read's other columns by
    // name, and no worker calls it, so the ledger floor and the worker minimum stay.
    // Provider status readback: the web reads the new v3 sending-state door, so the web minimum moves.
    // The nullable columns and the recovery body keep the worker's signature and shape, and v2 stays
    // for older web builds, so the worker minimum and the ledger floor stay.
    // Booking sync core: the tables take provider-neutral names and the neutral doors are added,
    // but every door a deployed build calls stays as a wrapper with its old signature and result
    // keys, so nothing an older web or worker calls changes and the ledger floor stays. The web
    // minimum moves because this build names the two booking task kinds by their new names: against
    // an older head its Tasks reader would skip every booking task, so it fails readiness instead.
    // No worker reads a task kind or calls a new door yet, so the worker minimum stays.
    // The Google Calendar scheduling link revision keeps the signatures of the four doors it patches
    // and only widens which links they accept. A web build that sends a Google link against a database
    // without it would fail at the Member's save, so the web minimum follows the head and readiness
    // fails first. No worker sends a scheduling link and an older build never sends a Google one, so the
    // worker minimum and the ledger floor stay.
    // Booking task provider: the task document keeps its keys and shape, and its reason, null for
    // the two booking kinds until now, carries their provider code. An older web never reads reason
    // for those kinds and this build reads a missing one as no provider, so the web minimum and the
    // ledger floor stay. This build's worker calls the booking sync core's neutral doors instead of
    // the cal.com wrappers, so the worker minimum moves to that revision and an older database fails
    // the worker's readiness rather than every booking call.
    // Calendly booking sync: the worker's Calendly webhook route calls the new
    // load_booking_webhook_target door and its catch-up the new load_booking_sync_context door,
    // and it sends successorUid, which an older booking door ignores and so loses a reschedule
    // whose original was never stored. The worker minimum moves with the head so an older database
    // fails worker readiness instead. The booking door keeps its signature and result shape, a
    // cal.com booking without successorUid applies as before, and no web build calls anything new,
    // so the web minimum and the ledger floor stay.
    // Calendly catch-up repair: the worker stores a Calendly catch-up position through
    // finish_booking_sync, which an older body refuses as a malformed sync token, and re-creates a
    // lost subscription through the new replace_booking_subscription door, so the worker minimum
    // would move with this head. finish_booking_sync keeps its signature and outcomes, the sync
    // token check only widens, and no web build calls anything new, so the web minimum and the
    // ledger floor stay.
    // Calendly link ownership: the web's Company card reads the new load_booking_connections_v2
    // door, so the web minimum moves with the head. The worker's setup sends providerSchedulingUrl
    // to settle_booking_connection_work, whose older body ignores keys it does not know, so a
    // Calendly connection set up against it would lose its scheduling page for good and its Roles'
    // links would read as unknown. The worker minimum moves with the head too, so such a database
    // fails worker readiness instead. load_booking_connections keeps its exact shape for deployed
    // web builds and the settle door keeps its signature and outcomes, so the ledger floor stays.
    // Google Calendar sync adds a nullable column, worker doors and two web sign-in doors, and
    // replaces the booking door with the same signature and result keys; only Google bookings see
    // its new rule. Nothing an older web or worker calls changes, so the ledger floor stays. Both
    // runtime minimums move to the sync revision: this web reads an abandoned sign-in and closes a
    // refused one, and this worker runs the Google sync, through doors no older head has.
    // Channel renewal adds four nullable columns (the renewal claim and a staged channel id and token
    // envelope beside the live ones) and five worker doors, and replaces the ping door with the same
    // signature and outcomes so a ping on the staged channel counts too. Nothing an older web or
    // worker calls changes, so the ledger floor stays. This worker calls the renewal doors and loads a
    // ping's channel token through the new token door, so the worker minimum moves to that revision.
    // Booking cancellation follow-up replaces the booking trigger and the Slack task work-is-done
    // check with the same signatures and adds an ungranted helper. No runtime calls anything new
    // and every result shape is unchanged, so the ledger floor and both runtime minimums stay.
    // The client-channel Slack message revision replaces the Slack event intake with the same
    // signature and one new outcome that stores nothing. A new web build reads that outcome but
    // never needs it, so no minimum moves. An older web build answers it 503 until it is replaced,
    // and Slack's retry reaches the new build; only a refused message is affected.
    // Inactive owner replies: the open, reply, Decline and Not interested doors stop refusing an
    // archived Role or inactive Company, with the same signatures and results, and the plain Email
    // thread read turns Submit and linking off for such a thread with the same keys. The web now
    // offers those actions there, so the web minimum moves and an older database fails readiness
    // instead of refusing the click. An older web build reads the same document and only offers
    // less, and no worker door changes, so the worker minimum and the ledger floor stay.
    // The hiring manager edit adds one web door the Role overview now calls, so the web minimum
    // moves with the head. It also replaces three booking link doors with the same signatures and
    // outcomes; they now answer unavailable for a link no live Role names, an outcome every
    // deployed caller handles, so the worker minimum and the ledger floor stay.
    expect(MAX_SCHEMA_REVISION).toBe("20261212201451");
  });
  it("refuses a web build against a database whose Company register read does not report released mailboxes", () => {
    // The Company register adapter always selects inbox_released_at, which the released mailboxes
    // revision added as the read's last column, and refuses a row without it rather than reading a
    // released mailbox as held. Later migrations can move the web minimum on, so the revision the
    // adapter needs is named here and the minimum stays at least it.
    const releasedMailboxesRevision = "20261209223436";
    expect(WEB_MIN_SCHEMA_REVISION >= releasedMailboxesRevision).toBe(true);
    for (const [currentRevision, status] of [
      ["20261206002915", "incompatible"],
      [releasedMailboxesRevision, "compatible"],
    ] as const) {
      expect(
        evaluateSchemaCompatibility(
          { currentRevision, minimumRuntimeRevision: "20261130133859" },
          releasedMailboxesRevision,
        ).status,
      ).toBe(status);
    }
  });
  it("refuses a web build against a database below the data signal kinds, whose review metrics door returns sixteen signal rows", () => {
    // A web build at this head reads exactly sixteen signal buckets and a signal that carries a function,
    // and refuses a door that returns fourteen or a signal with no function key, so it must not run against
    // a database from before the revision that widened them. A worker before it cannot read the enrichment
    // or apply a derivation of schema 2. The web minimum has moved on since, so the revision that widened
    // them is named here and the minimum is at least it.
    expect(WEB_MIN_SCHEMA_REVISION >= "20261130133859").toBe(true);
    const before = {
      currentRevision: "20261130133858",
      minimumRuntimeRevision: "20261130133856",
    };
    expect(
      evaluateSchemaCompatibility(before, WEB_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
    expect(
      evaluateSchemaCompatibility(before, WORKER_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: MAX_SCHEMA_REVISION,
          minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
        },
        WEB_MIN_SCHEMA_REVISION,
      ).status,
    ).toBe("compatible");
  });
  it("refuses a web build against a database that lacks the settings read's last key", () => {
    // The panel's exact-key decoder needs low_approval_cycle_count, which the remaining limits
    // revision added to the settings document the web read returns. The web minimum has moved
    // on since, so the revision this decoder needs is named here.
    const settingsReadRevision = "20261124072003";
    for (const [currentRevision, status] of [
      ["20261124031110", "incompatible"],
      ["20261124072003", "compatible"],
    ] as const) {
      expect(
        evaluateSchemaCompatibility(
          {
            currentRevision,
            minimumRuntimeRevision: autonomousSourcingLedgerFloor,
          },
          settingsReadRevision,
        ).status,
      ).toBe(status);
    }
  });
  it("refuses a web build against a database that lacks the review metrics door", () => {
    // The Metrics pages call the door the review metrics revision added and decode its document
    // by exact keys. The web minimum has moved on since, so the revision they need is named here.
    const reviewMetricsRevision = "20261124163534";
    for (const [currentRevision, status] of [
      ["20261124072003", "incompatible"],
      ["20261124163534", "compatible"],
    ] as const) {
      expect(
        evaluateSchemaCompatibility(
          {
            currentRevision,
            minimumRuntimeRevision: autonomousSourcingLedgerFloor,
          },
          reviewMetricsRevision,
        ).status,
      ).toBe(status);
    }
  });
  it("refuses a web build against a database that lacks the outcome metrics door", () => {
    // The Metrics pages call the door the outcome metrics revision added and decode its document
    // by exact keys. The web minimum has moved on since, so the revision they need is named here.
    const outcomeMetricsRevision = "20261125001916";
    for (const [currentRevision, status] of [
      ["20261124163534", "incompatible"],
      [WEB_MIN_SCHEMA_REVISION, "compatible"],
      // The LinkedIn Members facts revision later raised the web minimum past
      // the outcome metrics one, so a compatible database is at that minimum.
      [WEB_MIN_SCHEMA_REVISION, "compatible"],
    ] as const) {
      expect(
        evaluateSchemaCompatibility(
          {
            currentRevision,
            minimumRuntimeRevision: autonomousSourcingLedgerFloor,
          },
          outcomeMetricsRevision,
        ).status,
      ).toBe(status);
    }
  });
  it("refuses a web build against a database that lacks the Role Brain seniority band doors", () => {
    // The Role Brain card and the switch call the three version-2 doors the seniority band revision
    // added, and decode the approval read and the home read by exact keys and a closed readiness set.
    // The web minimum has moved on since, so the revision they need is named here.
    const seniorityBandRevision = "20261127024117";
    for (const [currentRevision, status] of [
      ["20261127011544", "incompatible"],
      ["20261127024117", "compatible"],
    ] as const) {
      expect(
        evaluateSchemaCompatibility(
          {
            currentRevision,
            minimumRuntimeRevision: bandRuntimeMinimum,
          },
          seniorityBandRevision,
        ).status,
      ).toBe(status);
    }
  });
  it("refuses a web or worker build against a database that does not apply the band gates", () => {
    // The Role page, the start and Refresh requests, the cron's visit and a finished build map the
    // band refusal the gates answer, and run the cycle and build gates against a database that applies
    // them: an older database would let a Role with no band open a cycle.
    const bandGatesRevision = "20261127041922";
    for (const minimum of [bandGatesRevision]) {
      for (const [currentRevision, status] of [
        ["20261127024117", "incompatible"],
        [bandGatesRevision, "compatible"],
        [MAX_SCHEMA_REVISION, "compatible"],
      ] as const) {
        expect(
          evaluateSchemaCompatibility(
            {
              currentRevision,
              minimumRuntimeRevision: bandRuntimeMinimum,
            },
            minimum,
          ).status,
        ).toBe(status);
      }
    }
  });
  it("refuses a worker build against a database that lacks the persona band door, and leaves the web build alone", () => {
    // The persona stage calls begin_autonomous_sourcing_persona_v3 to read the band it clamps to, so a
    // database before it must fail the worker's readiness and not a cycle's persona step. The web
    // build calls no such door and keeps the band gates revision as its minimum.
    const bandGatesRevision = "20261127041922";
    const personaBandRevision = "20261127053514";
    const state = (currentRevision: string) => ({
      currentRevision,
      minimumRuntimeRevision: bandRuntimeMinimum,
    });
    expect(
      evaluateSchemaCompatibility(state(bandGatesRevision), personaBandRevision)
        .status,
    ).toBe("incompatible");
    expect(
      evaluateSchemaCompatibility(
        state(personaBandRevision),
        personaBandRevision,
      ).status,
    ).toBe("compatible");
    expect(
      evaluateSchemaCompatibility(state(bandGatesRevision), bandGatesRevision)
        .status,
    ).toBe("compatible");
  });
  it("refuses a web or worker build against a database that lacks the judge band doors", () => {
    // The worker calls begin_autonomous_sourcing_judgement_batch_v4, settle_autonomous_sourcing_judgement_batch_v2
    // and begin_autonomous_sourcing_judge_replay_batch_v2, and the web build calls
    // load_autonomous_sourcing_review_queue_v4, so a database before them must fail either one's
    // readiness and not a cycle's judging step or a Member's review page.
    const personaBandRevision = "20261127053514";
    const judgeBandRevision = "20261127071815";
    for (const minimum of [
      WEB_MIN_SCHEMA_REVISION,
      WORKER_MIN_SCHEMA_REVISION,
    ]) {
      expect(minimum >= judgeBandRevision).toBe(true);
      expect(
        evaluateSchemaCompatibility(
          {
            currentRevision: personaBandRevision,
            minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
          },
          minimum,
        ).status,
      ).toBe("incompatible");
      expect(
        evaluateSchemaCompatibility(
          {
            currentRevision: MAX_SCHEMA_REVISION,
            minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
          },
          minimum,
        ).status,
      ).toBe("compatible");
    }
  });
  it("refuses a web or worker build against a database without the Google Calendar doors", () => {
    const before = {
      currentRevision: "20261211011906",
      minimumRuntimeRevision: "20261130133859",
    };
    expect(
      evaluateSchemaCompatibility(before, WEB_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
    expect(
      evaluateSchemaCompatibility(before, WORKER_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
  });
  it("refuses a worker build against a database without the channel renewal doors", () => {
    // The renewal function calls claim_google_calendar_renewals and the store, settle and discard
    // channel doors, and the ping route loads its token through load_google_calendar_channel_token;
    // only the channel renewal revision adds them. The web calls none of them; its minimum moved
    // on later for inactive owner replies, which the exact minimums below pin.
    const before = {
      currentRevision: "20261211022300",
      minimumRuntimeRevision: "20261130133859",
    };
    expect(
      evaluateSchemaCompatibility(before, WORKER_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
  });
  it("refuses a web build against a database that lacks the v3 sending-state read", () => {
    // The web reads Sending progress only through load_campaign_sending_state_v3, which the
    // provider status readback revision adds.
    const before = {
      currentRevision: "20261209223436",
      minimumRuntimeRevision: "20261130133859",
    };
    expect(
      evaluateSchemaCompatibility(before, WEB_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
  });
  it("refuses web and worker builds against a database without the booking sync core", () => {
    // The Tasks reader of this build knows booking_ambiguous and booking_connection_unhealthy
    // only, which the booking sync core revision renames every row to, and this build's worker
    // calls only that revision's neutral booking doors, and since the Calendly booking sync
    // revision its doors too, so the worker needs a later head: since the Calendly link ownership
    // revision, that one.
    const before = {
      currentRevision: "20261210010227",
      minimumRuntimeRevision: "20261130133859",
    };
    expect(
      evaluateSchemaCompatibility(before, WEB_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
    expect(
      evaluateSchemaCompatibility(before, WORKER_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
  });
  it("refuses a worker build against a database without the Calendly booking doors", () => {
    // The worker calls load_booking_webhook_target and load_booking_sync_context and sends
    // successorUid, which the Calendly booking sync revision adds.
    const before = {
      currentRevision: "20261211000544",
      minimumRuntimeRevision: "20261130133859",
    };
    expect(
      evaluateSchemaCompatibility(before, WORKER_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
  });
  it("refuses a worker build against a database without the Calendly subscription repair door", () => {
    // The catch-up stores its Calendly position as the sync token, which the Calendly booking
    // sync revision's finish_booking_sync refuses, and repairs a subscription through
    // replace_booking_subscription, which the catch-up repair revision adds.
    const before = {
      currentRevision: "20261211011906",
      minimumRuntimeRevision: "20261130133859",
    };
    expect(
      evaluateSchemaCompatibility(before, WORKER_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
  });
  it("refuses web and worker builds against a database without the Calendly link ownership revision", () => {
    // The web's Company card reads load_booking_connections_v2, and the worker's setup sends
    // providerSchedulingUrl, which an older settle door silently drops. Later revisions move both
    // minimums on, so the revision these reads need is named here and the minimums stay at least it.
    const linkOwnershipRevision = "20261211021508";
    expect(WEB_MIN_SCHEMA_REVISION >= linkOwnershipRevision).toBe(true);
    expect(WORKER_MIN_SCHEMA_REVISION >= linkOwnershipRevision).toBe(true);
    const before = {
      currentRevision: "20261211021505",
      minimumRuntimeRevision: "20261130133859",
    };
    expect(
      evaluateSchemaCompatibility(before, WEB_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
    expect(
      evaluateSchemaCompatibility(before, WORKER_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
  });
  it("refuses web and worker builds against a database without the Google Calendar sync revision", () => {
    // The web reads an abandoned sign-in and closes a refused one, and the worker runs the Google
    // sync, through doors the Google Calendar sync revision adds.
    const before = {
      currentRevision: "20261211021508",
      minimumRuntimeRevision: "20261130133859",
    };
    expect(
      evaluateSchemaCompatibility(before, WEB_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
    expect(
      evaluateSchemaCompatibility(before, WORKER_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
    // Later revisions move both minimums on (channel renewal the worker's, inactive owner replies
    // the web's), so each stays at least the sync revision.
    const googleSync = { ...before, currentRevision: "20261211022300" };
    expect(WEB_MIN_SCHEMA_REVISION >= googleSync.currentRevision).toBe(true);
    expect(WORKER_MIN_SCHEMA_REVISION >= googleSync.currentRevision).toBe(true);
  });
  it("refuses a web build against a database whose Triage doors still refuse an inactive owner", () => {
    // The thread screen offers Reply, Decline and Not interested on an archived Role's thread
    // only because the inactive owner revision lets those doors accept it.
    const before = {
      currentRevision: "20261212183019",
      minimumRuntimeRevision: "20261130133859",
    };
    expect(
      evaluateSchemaCompatibility(before, WEB_MIN_SCHEMA_REVISION).status,
    ).toBe("incompatible");
    expect(
      evaluateSchemaCompatibility(before, WORKER_MIN_SCHEMA_REVISION).status,
    ).toBe("compatible");
  });
  it("keeps a worker at its minimum compatible with the persona lessons head", () => {
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: MAX_SCHEMA_REVISION,
          minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
        },
        WORKER_MIN_SCHEMA_REVISION,
      ).status,
    ).toBe("compatible");
    expect(WEB_MIN_SCHEMA_REVISION).toBe("20261212201451");
    expect(WORKER_MIN_SCHEMA_REVISION).toBe("20261211022400");
    expect(MINIMUM_RUNTIME_SCHEMA_REVISION).toBe("20261130133859");
  });
  it("rejects pre-native workers and accepts unchanged web storage reads", () => {
    expect(MAX_SCHEMA_REVISION > "20261018075038").toBe(true);
    expect(MINIMUM_RUNTIME_SCHEMA_REVISION > "20261018075038").toBe(true);
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: "20261018075038",
          minimumRuntimeRevision: "20261017233725",
        },
        WORKER_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({ status: "incompatible" });
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: MAX_SCHEMA_REVISION,
          minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
        },
        WEB_MIN_SCHEMA_REVISION,
      ).status,
    ).toBe("compatible");
  });
  it.each([WEB_MIN_SCHEMA_REVISION, WORKER_MIN_SCHEMA_REVISION])(
    "requires draft-input contracts for runtime %s and accepts later additive changes",
    (runtimeMinimum) => {
      for (const currentRevision of [
        "20260920150000",
        "20260921010000",
        "20260921095000",
        "20260921130000",
        "20260921140000",
      ]) {
        expect(
          evaluateSchemaCompatibility(
            { currentRevision, minimumRuntimeRevision: "20260920150000" },
            runtimeMinimum,
          ).status,
        ).toBe("incompatible");
      }
      for (const currentRevision of [runtimeMinimum, MAX_SCHEMA_REVISION]) {
        expect(
          evaluateSchemaCompatibility(
            { currentRevision, minimumRuntimeRevision: runtimeMinimum },
            runtimeMinimum,
          ).status,
        ).toBe(
          currentRevision < runtimeMinimum ? "incompatible" : "compatible",
        );
      }
    },
  );
  it.each([
    {
      currentRevision: MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: MIN_SCHEMA_REVISION,
    },
    {
      currentRevision: MAX_SCHEMA_REVISION,
      minimumRuntimeRevision: MAX_SCHEMA_REVISION,
    },
  ])("accepts an overlapping database window: $currentRevision", (state) => {
    const result = evaluateSchemaCompatibility(state);

    expect(result).toEqual({ ...state, status: "compatible" });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("requires the protected Candidate-evaluation read for the web runtime", () => {
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: "20260907085155",
          minimumRuntimeRevision: MIN_SCHEMA_REVISION,
        },
        WEB_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({ status: "incompatible" });
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: WEB_MIN_SCHEMA_REVISION,
          minimumRuntimeRevision: MIN_SCHEMA_REVISION,
        },
        WEB_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({
      currentRevision: WEB_MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: MIN_SCHEMA_REVISION,
      status: "compatible",
    });
  });

  it("requires shared history admission commands for the worker runtime", () => {
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: "20260918150000",
          minimumRuntimeRevision: "20260917042941",
        },
        WORKER_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({ status: "incompatible" });
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: WORKER_MIN_SCHEMA_REVISION,
          minimumRuntimeRevision: WORKER_MIN_SCHEMA_REVISION,
        },
        WORKER_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({
      currentRevision: WORKER_MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: WORKER_MIN_SCHEMA_REVISION,
      status: "compatible",
    });
  });

  it.each([
    {
      currentRevision: null,
      minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
    },
    {
      currentRevision: MAX_SCHEMA_REVISION,
      minimumRuntimeRevision: null,
    },
    { currentRevision: "invalid", minimumRuntimeRevision: MIN_SCHEMA_REVISION },
    { currentRevision: MIN_SCHEMA_REVISION, minimumRuntimeRevision: "" },
    {
      currentRevision: "20260827114316",
      minimumRuntimeRevision: "20260827114316",
    },
    {
      currentRevision: "20260827114317",
      minimumRuntimeRevision: "20260827114317",
    },
    {
      currentRevision: revisionBeyondMaximum,
      minimumRuntimeRevision: revisionBeyondMaximum,
    },
    {
      currentRevision: MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: MAX_SCHEMA_REVISION,
    },
  ])(
    "rejects an invalid or non-overlapping database window: $currentRevision/$minimumRuntimeRevision",
    (state) => {
      const result = evaluateSchemaCompatibility(state);

      expect(result).toEqual({ status: "incompatible" });
      expect(Object.isFrozen(result)).toBe(true);
    },
  );
});
