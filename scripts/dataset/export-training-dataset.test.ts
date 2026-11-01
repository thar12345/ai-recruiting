import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { queryPlanMentionsProtectedAttribute } from "@provena/contracts";
import {
  findTrainingDatasetPersonalData,
  trainingDatasetSplitForRole,
} from "@provena/domain";
import type { Client } from "pg";

import {
  parseProductionTrainingDatasetEnv,
  productionTrainingDatasetProjectRef,
  type ProductionTrainingDatasetConfig,
} from "../../packages/config/src/internal/dataset-env.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import {
  assertNoNeverWrittenColumns,
  trainingDatasetAuditPath,
} from "./build-release.js";
import {
  readTrainingDatasetColumnClassification,
  trainingDatasetNeverWrittenColumns,
  type DatasetRelationInventoryRow,
} from "./classification.js";
import {
  parseTrainingDatasetExportArguments,
  runTrainingDatasetExportCli,
  trainingDatasetExportUsage,
  type TrainingDatasetClient,
  type TrainingDatasetExportDependencies,
} from "./export-training-dataset.js";
import {
  trainingDatasetManifestChecksum,
  verifyTrainingDatasetBundle,
} from "./manifest.js";
import {
  trainingDatasetDryRunPseudonymKey,
  trainingDatasetHmac,
} from "./pseudonym-key.js";
import { trainingDatasetQueryName } from "./selection.js";
import { runTrainingDatasetVerifyCli } from "./verify-training-dataset.js";

const classification = readTrainingDatasetColumnClassification();
const productionKey = "11".repeat(32);
const failureLine = "Training dataset export failed.";
const asOf = "2026-10-13T00:00:00.000Z";
const snapshotAt = new Date("2026-10-15T00:00:00.000Z");
const signOff = Object.freeze({
  reference: "Synthetic legal decision",
  signedOffOn: "2026-10-12",
});
const productionConfig: ProductionTrainingDatasetConfig = Object.freeze({
  appVersion: "b".repeat(40),
  datasetUrl: "dataset-url",
  projectRef: productionTrainingDatasetProjectRef,
  pseudonymKey: productionKey,
});

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

/** The first synthetic Role ids that land in train and in eval under `key`. */
function splitRoles(key: string): { evalRole: string; trainRole: string } {
  const hmac = trainingDatasetHmac(key);
  let trainRole: string | undefined;
  let evalRole: string | undefined;
  for (
    let n = 0x1000;
    trainRole === undefined || evalRole === undefined;
    n += 1
  ) {
    const split = trainingDatasetSplitForRole(hmac, uuid(n), 80);
    if (split === "train") trainRole ??= uuid(n);
    else evalRole ??= uuid(n);
  }
  return { evalRole, trainRole };
}

const names = {
  p1: ["Priya", "Okafor"],
  p2: ["Mateo", "Lindqvist"],
  p3: ["Ingrid", "Castellanos"],
  p4: ["Tobias", "Wainwright"],
  p5: ["Farah", "Delacroix"],
  p6: ["Hana", "Brookfield"],
} as const;
const nameTokens = Object.values(names).flat();
const clientNames = ["Lumen Freight", "lumenfreight", "Brightwave"];

type Row = Record<string, unknown>;

/**
 * A synthetic snapshot: two Roles of an allowed Company (one train, one
 * eval), a Role of a Company denied since, people who overlap splits, a
 * calibration sample, a judge run on another projection version, free text
 * carrying names and an email, and a protected rule with its evidence.
 */
function fixture(key: string) {
  const { evalRole, trainRole } = splitRoles(key);
  const companyA = uuid(0xa1);
  const companyB = uuid(0xb1);
  const deniedRole = uuid(0x2001);
  const people = {
    p1: uuid(0x101),
    p2: uuid(0x102),
    p3: uuid(0x103),
    p4: uuid(0x104),
    p5: uuid(0x105),
    p6: uuid(0x106),
  };
  const snapshot = (person: keyof typeof people) =>
    uuid(0x200 + Number(person.slice(1)));
  const day = (value: string) => new Date(value);
  const roleOf = { train: trainRole, eval: evalRole, denied: deniedRole };
  const companyOfRole = (role: string) =>
    role === deniedRole ? companyB : companyA;
  const run = (role: string) =>
    uuid(role === trainRole ? 0x301 : role === evalRole ? 0x302 : 0x303);
  const version = (role: string) =>
    uuid(role === trainRole ? 0x401 : role === evalRole ? 0x402 : 0x403);

  const decisionSpecs = [
    {
      id: 0x501,
      role: roleOf.train,
      person: "p1",
      action: "approve",
      consent: [true, true],
      judge: 0x701,
    },
    {
      id: 0x502,
      role: roleOf.eval,
      person: "p1",
      action: "reject",
      consent: [true, true],
      judge: null,
    },
    {
      id: 0x503,
      role: roleOf.train,
      person: "p2",
      action: "approve",
      consent: [true, true],
      judge: null,
    },
    {
      id: 0x504,
      role: roleOf.train,
      person: "p3",
      action: "reject",
      consent: [true, true],
      judge: 0x701,
    },
    {
      id: 0x505,
      role: roleOf.eval,
      person: "p4",
      action: "approve",
      consent: [true, true],
      judge: null,
    },
    {
      id: 0x506,
      role: roleOf.denied,
      person: "p5",
      action: "approve",
      consent: [true, false],
      judge: null,
    },
    {
      id: 0x508,
      role: roleOf.train,
      person: "p6",
      action: "approve",
      consent: [true, true],
      judge: 0x702,
    },
  ] as const;
  const result = (id: number) => uuid(id + 0x100);
  const candidacy = (id: number) => uuid(id + 0x200);
  const evaluation = (id: number) => uuid(id + 0x300);

  const decisions: Row[] = decisionSpecs.map((spec) => ({
    action: spec.action,
    actor_member_id: uuid(0x901),
    bulk_operation_id: null,
    candidacy_id: candidacy(spec.id),
    decision_context_json: {
      band: "strong",
      company: "Northwind Systems",
      dwellMs: 1200,
      ordinalOnPage: 1,
      page: 1,
      pageSize: 25,
      review: "pending",
      schemaVersion: 1,
      score: 0.8,
      tier: 1,
      view: "list",
    },
    feedback_event_id: spec.id === 0x501 ? uuid(0xf01) : null,
    id: uuid(spec.id),
    occurred_at: day("2026-10-12T10:00:00.000Z"),
    recorded_at: day("2026-10-12T10:00:01.000Z"),
    selection_company_id: companyOfRole(spec.role),
    selection_consent_allowed: spec.consent[0],
    selection_consent_at_snapshot: spec.consent[1],
    selection_person_id: people[spec.person],
    selection_role_id: spec.role,
    sourcing_run_result_id: result(spec.id),
  }));
  const evidence = {
    evaluatorVersion: 1,
    requirements: [
      {
        closeness: null,
        evidence: {
          ageBasis: null,
          estimatedAge: null,
          graduationYear: 2012,
          inferredGender: "female",
        },
        id: "female-only",
        status: "met",
      },
      {
        closeness: 0.5,
        evidence: { employer: "Northwind Systems", months: 30 },
        id: "ex-employer",
        status: "met",
      },
    ],
    schemaVersion: 6,
  };
  const results: Row[] = decisionSpecs.map((spec) => ({
    band: "strong",
    candidacy_id: candidacy(spec.id),
    carried_from_result_id: null,
    code_checklist_evidence_json: evidence,
    created_at: day("2026-10-12T09:00:00.000Z"),
    eligibility: "eligible",
    id: result(spec.id),
    is_net_new: true,
    match_rank: 1,
    match_score: "0.8000",
    person_id: people[spec.person],
    profile_snapshot_id: snapshot(spec.person),
    provider_rank: 3,
    review_disposition: "reviewed",
    role_id: spec.role,
    signal_scores_json: { criteria: [] },
    sourcing_run_id: run(spec.role),
    strategy_version_id: version(spec.role),
  }));
  const evaluations: Row[] = decisionSpecs.map((spec) => ({
    ai_run_id: spec.judge === null ? null : uuid(spec.judge),
    candidacy_id: candidacy(spec.id),
    checklist_evidence_json: evidence,
    created_at: day("2026-10-12T09:30:00.000Z"),
    evaluation_kind: "judge",
    id: evaluation(spec.id),
    person_id: people[spec.person],
    profile_snapshot_id: snapshot(spec.person),
    ranking_reason: `Strong match for ${names[spec.person][0]} ${names[spec.person][1]}`,
    role_id: spec.role,
    score: "0.8000",
    sourcing_run_result_id: result(spec.id),
    strategy_version_id: version(spec.role),
    thresholds_version: 1,
    tier: 1,
  }));
  const profiles: Row[] = (Object.keys(people) as (keyof typeof people)[]).map(
    (person) => ({
      content_checksum: "c".repeat(64),
      country_code: "PT",
      evidence_scope: "full",
      first_name: names[person][0],
      full_name: `${names[person][0]} ${names[person][1]}`,
      id: snapshot(person),
      last_name: names[person][1],
      observed_at: day("2026-10-01T08:00:00.000Z"),
      person_id: people[person],
      profile_json: {
        currentCompanyName: "Northwind Systems",
        currentEmployment: [
          {
            companyId: 42,
            employerName: "Northwind Systems",
            endDate: null,
            startDate: { precision: "day", value: "2021-03-14" },
            title: "Staff Engineer (Payments)",
          },
        ],
        currentTitle: "Staff Engineer (Payments)",
        fullName: `${names[person][0]} ${names[person][1]}`,
        headline: `${names[person][0]} ${names[person][1]} - engineer`,
        linkedinUrl: "https://www.linkedin.com/in/synthetic-person",
        location: "Lisbon, Portugal",
        pastEmployment: [
          {
            companyId: 7,
            employerName: "Harbor Analytics",
            endDate: { precision: "month", value: "2021-02" },
            startDate: { precision: "year", value: "2017" },
            title: "Engineer",
          },
        ],
        schools: [
          {
            endDate: { precision: "day", value: "2014-06-30" },
            name: "University of Porto",
            startDate: { precision: "year", value: "2010" },
          },
        ],
      },
      profile_redacted_at: null,
      profile_schema_version: 3,
      provider: "crust",
    }),
  );
  const strategyVersion = (role: string): Row => ({
    ai_run_id: null,
    company_brain_version_id: uuid(0xc01),
    created_at: day("2026-10-11T08:00:00.000Z"),
    filters_json: {
      definitions: [],
      filters: [],
      kind: "checklist",
      notes: {
        assumptions: ["Ask recruiting@lumenfreight.io before widening"],
      },
      ranking: [{ text: "Prefers payments platform depth" }],
      requirements: [
        {
          allowance: null,
          id: "female-only",
          label: "Women only",
          rule: { kind: "inferred_gender", value: "female" },
        },
        {
          allowance: null,
          id: "ex-employer",
          label: "Worked at Lumen Freight or Northwind",
          rule: {
            companyIds: [1, 2],
            kind: "employer",
            quantifier: "past",
            values: ["Lumen Freight", "Northwind Systems"],
          },
        },
        {
          allowance: null,
          id: "judgement-1",
          label: "Payments depth",
          rule: { kind: "judgement", text: "Built payment systems at scale" },
        },
      ],
      schemaVersion: 1,
      sort: "stable",
    },
    id: version(role),
    parent_version_id: null,
    prompt_text:
      role === trainRole
        ? "Find payments leads for Lumen Freight"
        : "Find payments platform engineers",
    role_brain_version_id: uuid(0xc02),
    source: "generated",
    strategy_id: uuid(0x450),
    version_number: 1,
  });
  const roles: Row[] = [trainRole, evalRole, deniedRole].map((role) => ({
    activated_at: day("2026-10-02T08:00:00.000Z"),
    archived_at: null,
    company_id: companyOfRole(role),
    created_at: day("2026-10-01T08:00:00.000Z"),
    id: role,
    status: "active",
    title: "Senior Platform Engineer",
  }));
  const tables: Record<string, Row[]> = {
    ai_prompt_versions: [
      {
        activated_at: day("2026-10-01T00:00:00.000Z"),
        capability: "sourcing_profile_judgement",
        id: uuid(0x801),
        model_default: "synthetic-model",
        output_schema_json: { type: "object" },
        prompt_template: "Judge the profile against each criterion.",
        provider: "openai",
        reasoning_effort: "low",
        retired_at: null,
        schema_hash: "d".repeat(64),
        version_number: 1,
      },
    ],
    ai_run_sources: [
      {
        ai_run_id: uuid(0x701),
        content_checksum: "c".repeat(64),
        ordinal: 0,
        source_id: snapshot("p1"),
        source_type: "person_profile_snapshot",
      },
    ],
    ai_runs: [0x701, 0x702].map((id) => ({
      capability: "sourcing_profile_judgement",
      completed_at: day("2026-10-12T09:20:00.000Z"),
      created_at: day("2026-10-12T09:10:00.000Z"),
      id: uuid(id),
      model: "synthetic-model",
      output_json: {
        diagnostics: { note: "Okafor" },
        projectionVersion: id === 0x701 ? 1 : 99,
        settlementHash: "e".repeat(64),
      },
      output_schema_version: 1,
      prompt_version_id: uuid(0x801),
      provider: "openai",
      status: "succeeded",
    })),
    candidacies: decisionSpecs.map((spec) => ({
      current_pipeline_state: "approved",
      current_state_event_id: null,
      id: candidacy(spec.id),
      person_id: people[spec.person],
      role_id: spec.role,
      surfaced_at: day("2026-10-12T09:00:00.000Z"),
    })),
    candidate_evaluations: evaluations,
    candidate_state_events: [
      {
        actor_kind: "member",
        candidacy_id: candidacy(0x501),
        company_id: companyA,
        from_state: "surfaced",
        id: uuid(0xe01),
        occurred_at: day("2026-10-12T11:00:00.000Z"),
        role_id: trainRole,
        selection_consent_allowed: true,
        sequence_number: "1",
        source_type: "review_action",
        to_state: "approved",
      },
      {
        actor_kind: "member",
        candidacy_id: candidacy(0x504),
        company_id: companyA,
        from_state: "surfaced",
        id: uuid(0xe02),
        occurred_at: day("2026-10-12T11:00:00.000Z"),
        role_id: trainRole,
        selection_consent_allowed: false,
        sequence_number: "1",
        source_type: "review_action",
        to_state: "rejected",
      },
    ],
    companies: [
      {
        created_at: day("2026-09-01T00:00:00.000Z"),
        id: companyA,
        name: "Lumen Freight",
        primary_domain: "lumenfreight.io",
        status: "active",
      },
      {
        created_at: day("2026-09-01T00:00:00.000Z"),
        id: companyB,
        name: "Brightwave Labs",
        primary_domain: "brightwave.example",
        status: "active",
      },
    ],
    company_brain_versions: [
      {
        company_brain_id: uuid(0xc11),
        content_checksum: "c".repeat(64),
        created_at: day("2026-10-01T00:00:00.000Z"),
        id: uuid(0xc01),
        parent_version_id: null,
        schema_version: 1,
        source: "generated",
        version_number: 1,
      },
    ],
    criterion_evaluations: [
      {
        candidate_evaluation_id: evaluation(0x501),
        created_at: day("2026-10-12T09:30:00.000Z"),
        evidence_json: { schemaVersion: 1 },
        explanation: "Okafor led the payments rebuild",
        id: uuid(0xd01),
        outcome: "met",
        score_contribution: "0.5000",
        strategy_criterion_id: uuid(0x601),
        strategy_version_id: version(trainRole),
      },
      {
        candidate_evaluation_id: evaluation(0x504),
        created_at: day("2026-10-12T09:30:00.000Z"),
        evidence_json: { schemaVersion: 1 },
        explanation: "Led the payments rebuild",
        id: uuid(0xd02),
        outcome: "met",
        score_contribution: "0.5000",
        strategy_criterion_id: uuid(0x601),
        strategy_version_id: version(trainRole),
      },
    ],
    criterion_verdict_corrections: [
      {
        actor_member_id: uuid(0x901),
        candidate_evaluation_id: evaluation(0x501),
        criterion_evaluation_id: uuid(0xd01),
        human_verdict: "not_met",
        id: uuid(0xd11),
        judge_outcome: "met",
        note: "Priya never ran payments",
        occurred_at: day("2026-10-12T10:00:00.000Z"),
        review_action_id: uuid(0x501),
        strategy_criterion_id: uuid(0x601),
        strategy_version_id: version(trainRole),
      },
    ],
    feedback_events: [
      {
        actor_kind: "member",
        actor_member_id: uuid(0x901),
        candidacy_id: candidacy(0x501),
        company_id: companyA,
        id: uuid(0xf01),
        kind: "cpl_approval",
        occurred_at: day("2026-10-12T10:00:00.000Z"),
        reason_code: "domain_fit",
        reason_text: "Spoke to priya.okafor@example.com",
        role_brain_version_id: null,
        role_id: trainRole,
        selection_consent_allowed: true,
        source_type: "review_action",
        strategy_version_id: version(trainRole),
        structured_feedback_json: {
          note: "Priya",
          reasonCodes: ["domain_fit"],
          schemaVersion: 2,
          sourceCatalogVersion: 1,
          sourceKind: "catalog",
          sourceText: "Priya Okafor fits",
          tags: ["domain_fit"],
        },
        submission_id: null,
      },
    ],
    "messages+replies": [
      {
        candidacy_id: candidacy(0x504),
        classification_state: "classified",
        current_label: "interested",
        current_label_source: "classifier",
        id: uuid(0xa01),
        message_id: uuid(0xa01),
        predicted_label: "interested",
        received_at: day("2026-10-12T12:00:00.000Z"),
        selection_consent_allowed: true,
      },
    ],
    person_profile_snapshots: profiles,
    reply_label_events: [
      {
        from_label: null,
        id: uuid(0xa11),
        occurred_at: day("2026-10-12T12:05:00.000Z"),
        reply_message_id: uuid(0xa01),
        selection_consent_allowed: true,
        source: "classifier",
        to_label: "interested",
      },
    ],
    role_brain_versions: [
      {
        content_checksum: "c".repeat(64),
        created_at: day("2026-10-01T00:00:00.000Z"),
        id: uuid(0xc02),
        parent_version_id: null,
        role_brain_id: uuid(0xc12),
        schema_version: 1,
        source: "generated",
        version_number: 1,
      },
    ],
    roles,
    sourcing_label_samples: [
      {
        draw_seed: "seed-1",
        drawn_at: day("2026-10-12T09:45:00.000Z"),
        id: uuid(0xb01),
        labelled_at: day("2026-10-12T09:50:00.000Z"),
        person_id: people.p2,
        profile_snapshot_id: snapshot("p2"),
        retain_until: day("2027-10-12T00:00:00.000Z"),
        role_id: trainRole,
        sample_kind: "random",
        selection_company_id: companyA,
        selection_consent_allowed: true,
        selection_consent_at_snapshot: true,
        sourcing_run_id: run(trainRole),
        sourcing_run_result_id: result(0x503),
        strategy_version_id: version(trainRole),
      },
      {
        draw_seed: "seed-2",
        drawn_at: day("2026-10-12T09:45:00.000Z"),
        id: uuid(0xb02),
        labelled_at: null,
        person_id: people.p5,
        profile_snapshot_id: snapshot("p5"),
        retain_until: day("2027-10-12T00:00:00.000Z"),
        role_id: deniedRole,
        sample_kind: "random",
        selection_company_id: companyB,
        selection_consent_allowed: true,
        selection_consent_at_snapshot: false,
        sourcing_run_id: run(deniedRole),
        sourcing_run_result_id: result(0x506),
        strategy_version_id: version(deniedRole),
      },
    ],
    sourcing_run_results: results,
    sourcing_runs: [trainRole, evalRole, deniedRole].map((role) => ({
      carried_result_count: 0,
      company_brain_version_id: uuid(0xc01),
      completed_at: day("2026-10-12T09:05:00.000Z"),
      cost_cap_micro_usd: null,
      cost_micro_usd: 0,
      created_at: day("2026-10-12T08:55:00.000Z"),
      hidden_count: 0,
      id: run(role),
      label_samples_drawn_at: null,
      lineage_kind: "fresh",
      lineage_root_run_id: run(role),
      match_count: 3,
      near_miss_count: 0,
      net_new_count: 3,
      page_size: 25,
      parent_run_id: null,
      pool_as_of_date: "2026-10-12",
      pool_total_count: 40,
      qualified_count: 3,
      requested_batch_size: 25,
      requested_match_count: 25,
      returned_count: 3,
      role_brain_version_id: uuid(0xc02),
      role_id: role,
      run_number: 1,
      scanned_count: 40,
      source: "provider",
      started_at: day("2026-10-12T08:56:00.000Z"),
      status: "completed",
      strategy_id: uuid(0x450),
      strategy_version_id: version(role),
    })),
    sourcing_sample_labels: [
      {
        actor_member_id: uuid(0x901),
        id: uuid(0xb11),
        note: "Lindqvist looks right",
        occurred_at: day("2026-10-12T09:50:00.000Z"),
        overall_would_approve: true,
        sample_id: uuid(0xb01),
        selection_consent_allowed: true,
        strategy_criterion_id: null,
        strategy_version_id: version(trainRole),
        verdict: null,
      },
    ],
    strategy_criteria: [
      {
        criterion_key: "payments_depth",
        description: "Payments systems for Lumen Freight",
        effect: "boost",
        id: uuid(0x601),
        label: "Payments depth",
        ordinal: 1,
        source_role_brain_item_key: null,
        strategy_version_id: version(trainRole),
        weight: "1.0000",
        weight_label: "high",
      },
    ],
    strategy_versions: [
      strategyVersion(trainRole),
      strategyVersion(evalRole),
      strategyVersion(deniedRole),
    ],
    submission_decision_corrections: [],
    submission_decisions: [
      {
        actor_kind: "client",
        decision: "advance",
        decision_source: "slack",
        feedback_event_id: null,
        id: uuid(0x9a1),
        occurred_at: day("2026-10-12T14:00:00.000Z"),
        selection_consent_allowed: true,
        submission_id: uuid(0x991),
      },
    ],
    submissions: [
      {
        attempt_number: 1,
        candidacy_id: candidacy(0x501),
        company_id: companyA,
        decided_at: day("2026-10-12T14:00:00.000Z"),
        id: uuid(0x991),
        post_requested_at: day("2026-10-12T13:00:00.000Z"),
        posted_at: day("2026-10-12T13:01:00.000Z"),
        review_mode: "slack",
        role_brain_version_id: uuid(0xc02),
        role_id: trainRole,
        selection_consent_allowed: true,
        status: "decided",
        withdrawn_at: null,
      },
    ],
  };
  const lineage = new Map<string, string[]>([
    [companyA, [0x501, 0x502, 0x503, 0x504, 0x505, 0x508, 0x507].map(uuid)],
    [companyB, [uuid(0x506)]],
  ]);
  return {
    companies: [companyA, companyB],
    decisions,
    evalRole,
    lateIds: [uuid(0x507)],
    lineage,
    people,
    tables,
    trainRole,
  };
}

function matchingInventory(): DatasetRelationInventoryRow[] {
  return classification.tables.map((table) => ({
    granted_columns: table.columns.map(({ name }) => name),
    name: table.name,
    reader_policies: [
      {
        command: "r",
        name: `${table.name.slice("app.".length)}_dataset_reader_select`,
        permissive: true,
        qual: table.rowFilter,
        reader_only: true,
      },
    ],
    relkind: "r",
    row_security: true,
    table_select: false,
  }));
}

interface FakeOptions {
  readonly doorOutcome?: string;
  readonly rootIncomplete?: number;
  readonly inventory?: DatasetRelationInventoryRow[];
  readonly mutate?: (data: ReturnType<typeof fixture>) => void;
  readonly revision?: string;
}

function fakeDatabase(key: string, options: FakeOptions = {}) {
  const data = fixture(key);
  options.mutate?.(data);
  const statements: string[] = [];
  const doorCalls: unknown[][] = [];
  let sessions = 0;
  const tableFor: Record<string, string> = {
    candidacies: "candidacies",
    client_decision_corrections: "submission_decision_corrections",
    client_decisions: "submission_decisions",
    company_brain_versions: "company_brain_versions",
    companies: "companies",
    criterion_corrections: "criterion_verdict_corrections",
    criterion_evaluations: "criterion_evaluations",
    evaluations: "candidate_evaluations",
    feedback: "feedback_events",
    judge_run_sources: "ai_run_sources",
    judge_runs: "ai_runs",
    labels: "sourcing_sample_labels",
    profiles: "person_profile_snapshots",
    prompt_versions: "ai_prompt_versions",
    reply_label_events: "reply_label_events",
    reply_labels: "messages+replies",
    results: "sourcing_run_results",
    role_brain_versions: "role_brain_versions",
    roles: "roles",
    runs: "sourcing_runs",
    samples: "sourcing_label_samples",
    state_events: "candidate_state_events",
    strategy_criteria: "strategy_criteria",
    strategy_versions: "strategy_versions",
    submissions: "submissions",
  };
  const keyColumn: Record<string, string> = {
    candidacies: "id",
    client_decision_corrections: "submission_id",
    client_decisions: "submission_id",
    company_brain_versions: "id",
    companies: "id",
    criterion_corrections: "review_action_id",
    criterion_evaluations: "candidate_evaluation_id",
    evaluations: "sourcing_run_result_id",
    judge_run_sources: "ai_run_id",
    judge_runs: "id",
    labels: "sample_id",
    profiles: "id",
    prompt_versions: "id",
    reply_label_events: "reply_message_id",
    reply_labels: "candidacy_id",
    results: "id",
    role_brain_versions: "id",
    roles: "id",
    runs: "id",
    state_events: "candidacy_id",
    strategy_criteria: "strategy_version_id",
    strategy_versions: "id",
    submissions: "candidacy_id",
  };
  const query = async (text: string, values: unknown[] = []) => {
    statements.push(text.split("\n")[0] ?? "");
    // PostgreSQL refuses a bind whose length differs from the placeholders.
    const placeholders = Math.max(
      0,
      ...[...text.matchAll(/\$(\d+)/gu)].map((match) => Number(match[1])),
    );
    assert.equal(values.length, placeholders, text.split("\n")[0]);
    const name = trainingDatasetQueryName(text);
    if (name === "snapshot") return { rows: [{ snapshot_at: snapshotAt }] };
    if (name === "decisions") return { rows: data.decisions };
    if (name === "root_completeness") {
      return { rows: [{ incomplete: options.rootIncomplete ?? 0 }] };
    }
    if (name === "late_decisions")
      return { rows: data.lateIds.map((id) => ({ id })) };
    if (name === "lineage_companies")
      return { rows: data.companies.map((id) => ({ id })) };
    if (name === "lineage_page") {
      return {
        rows:
          values[1] === null
            ? (data.lineage.get(String(values[0])) ?? []).map((id) => ({
                decided_by_as_of: true,
                review_action_id: id,
              }))
            : [],
      };
    }
    if (name === "feedback") {
      const ids = new Set(values[0] as string[]);
      const candidacies = new Set(values[1] as string[]);
      return {
        rows: data.tables.feedback_events?.filter(
          (row) =>
            ids.has(String(row.id)) ||
            candidacies.has(String(row.candidacy_id)),
        ),
      };
    }
    if (name !== null) {
      const rows = data.tables[tableFor[name] ?? ""] ?? assert.fail(name);
      const column = keyColumn[name];
      if (column === undefined) return { rows };
      const ids = new Set(values[0] as string[]);
      return { rows: rows.filter((row) => ids.has(String(row[column]))) };
    }
    if (text.includes("current_backup_schema_state")) {
      return {
        rows: [
          {
            current_revision: options.revision ?? MAX_SCHEMA_REVISION,
            minimum_runtime_revision: MINIMUM_RUNTIME_SCHEMA_REVISION,
          },
        ],
      };
    }
    if (text.includes("has_column_privilege")) {
      return { rows: options.inventory ?? matchingInventory() };
    }
    if (text.includes("record_training_dataset_release")) {
      doorCalls.push(values);
      return {
        rows: [
          {
            outcome: options.doorOutcome ?? "recorded",
            release_id: uuid(0xfff),
          },
        ],
      };
    }
    return { rows: [] };
  };
  const connect = async (): Promise<TrainingDatasetClient> => {
    sessions += 1;
    return {
      end: (async () => undefined) as unknown as Client["end"],
      query: query as unknown as Client["query"],
    };
  };
  return {
    connect,
    data,
    doorCalls,
    get sessions() {
      return sessions;
    },
    statements,
  };
}

function dependencies(
  database: ReturnType<typeof fakeDatabase>,
  overrides: Partial<TrainingDatasetExportDependencies> = {},
) {
  const output: string[] = [];
  const errors: string[] = [];
  let productionConnects = 0;
  let localConnects = 0;
  const value: TrainingDatasetExportDependencies = {
    codeSha: () => "a".repeat(40),
    connectLocal: () => {
      localConnects += 1;
      return database.connect();
    },
    connectProduction: (config) => {
      assert.equal(config, productionConfig);
      productionConnects += 1;
      return database.connect();
    },
    loadProductionConfig: () => productionConfig,
    now: () => snapshotAt,
    readClassification: () => classification,
    signOff,
    stderr: (message) => errors.push(message),
    stdout: (message) => output.push(message),
    ...overrides,
  };
  return {
    errors,
    get localConnects() {
      return localConnects;
    },
    output,
    get productionConnects() {
      return productionConnects;
    },
    value,
  };
}

async function withOutput(
  operation: (output: string) => Promise<void>,
): Promise<void> {
  const parent = mkdtempSync(path.join(tmpdir(), "provena-training-dataset-"));
  try {
    await operation(parent);
  } finally {
    rmSync(parent, { force: true, recursive: true });
  }
}

function readJsonl(root: string, relativePath: string): Row[] {
  return readFileSync(path.join(root, relativePath), "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Row);
}

function bundleFiles(root: string, directory = ""): string[] {
  return readdirSync(path.join(root, directory), {
    withFileTypes: true,
  }).flatMap((entry) => {
    const relative = path.posix.join(directory, entry.name);
    return entry.isDirectory() ? bundleFiles(root, relative) : [relative];
  });
}

const acceptProjectionMismatch = "--accept-projection-mismatch";

/** The base fixture holds one decision judged under projection 99. */
function productionArguments(
  output: string,
  overrides: Record<string, string | null> = {},
): string[] {
  const flags: Record<string, string | null> = {
    "--as-of": asOf,
    "--confirm-project-ref": productionTrainingDatasetProjectRef,
    "--created-by": uuid(0x901),
    "--output": path.join(output, "release"),
    ...overrides,
  };
  return [
    ...Object.entries(flags).flatMap(([flag, value]) =>
      value === null ? [] : [flag, value],
    ),
    ...(overrides["--confirm-export"] === null ? [] : ["--confirm-export"]),
    ...(overrides[acceptProjectionMismatch] === null
      ? []
      : [acceptProjectionMismatch]),
  ];
}

function dryRunArguments(output: string, ...extra: string[]): string[] {
  return ["--dry-run", "--as-of", asOf, "--output", output, ...extra];
}

const uuidShape =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;

test("accepts only the documented flag shapes", () => {
  const valid = parseTrainingDatasetExportArguments(
    productionArguments("/tmp"),
  );
  assert.equal(valid?.dryRun, false);
  assert.deepEqual(
    parseTrainingDatasetExportArguments([
      "--",
      "--dry-run",
      "--as-of",
      asOf,
      "--output",
      "/tmp/out",
    ]),
    {
      acceptProjectionMismatch: false,
      asOf: new Date(asOf),
      dryRun: true,
      output: "/tmp/out",
    },
  );
  assert.deepEqual(
    parseTrainingDatasetExportArguments(
      dryRunArguments("/tmp/out", acceptProjectionMismatch),
    ),
    {
      acceptProjectionMismatch: true,
      asOf: new Date(asOf),
      dryRun: true,
      output: "/tmp/out",
    },
  );
  assert.equal(
    parseTrainingDatasetExportArguments(productionArguments("/tmp"))
      ?.acceptProjectionMismatch,
    true,
  );
  assert.equal(
    parseTrainingDatasetExportArguments(
      productionArguments("/tmp", { [acceptProjectionMismatch]: null }),
    )?.acceptProjectionMismatch,
    false,
  );
  for (const arguments_ of [
    [],
    ["--dry-run"],
    ["--dry-run", "--as-of", asOf],
    ["--dry-run", "--as-of", asOf, "--output", "relative/out"],
    ["--dry-run", "--as-of", "2026-10-13", "--output", "/tmp/out"],
    [
      "--dry-run",
      "--as-of",
      "2026-10-13T00:00:00+02:00",
      "--output",
      "/tmp/out",
    ],
    ["--dry-run", "--as-of", asOf, "--output", "/tmp/out", "--confirm-export"],
    [
      "--dry-run",
      "--as-of",
      asOf,
      "--output",
      "/tmp/out",
      "--created-by",
      uuid(1),
    ],
    ["--dry-run", "--dry-run", "--as-of", asOf, "--output", "/tmp/out"],
    dryRunArguments(
      "/tmp/out",
      acceptProjectionMismatch,
      acceptProjectionMismatch,
    ),
    ["--dry-run", "--as-of", asOf, "--as-of", asOf, "--output", "/tmp/out"],
    ["--dry-run", "--as-of", asOf, "--output", "/tmp/out", "extra"],
    productionArguments("/tmp", { "--confirm-export": null }),
    productionArguments("/tmp", { "--confirm-project-ref": null }),
    productionArguments("/tmp", { "--created-by": null }),
    productionArguments("/tmp", { "--created-by": "not-a-uuid" }),
  ]) {
    assert.equal(
      parseTrainingDatasetExportArguments(arguments_),
      null,
      arguments_.join(" "),
    );
  }
});

test("prints usage and connects nowhere for a malformed command", async () => {
  const database = fakeDatabase(productionKey);
  const run = dependencies(database);
  for (const arguments_ of [
    [],
    ["--dry-run", "--as-of", asOf, "--output", "/tmp/x", "--confirm-export"],
    productionArguments("/tmp", { "--confirm-export": null }),
  ]) {
    assert.equal(await runTrainingDatasetExportCli(arguments_, run.value), 2);
  }
  assert.deepEqual(run.errors, [
    trainingDatasetExportUsage,
    trainingDatasetExportUsage,
    trainingDatasetExportUsage,
  ]);
  assert.equal(database.sessions, 0);
});

test("refuses every unsafe production target before connecting", async () => {
  const validEnvironment = {
    APP_ENV: "production",
    APP_VERSION: "b".repeat(40),
    DATASET_DATABASE_URL: `postgresql://provena_dataset_reader_login.${productionTrainingDatasetProjectRef}:dataset-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    SUPABASE_PROJECT_REF: productionTrainingDatasetProjectRef,
    TRAINING_DATASET_PSEUDONYM_KEY: productionKey,
  };
  assert.equal(
    parseProductionTrainingDatasetEnv(validEnvironment).projectRef,
    productionTrainingDatasetProjectRef,
  );
  const cases: {
    label: string;
    arguments_?: (output: string) => string[];
    overrides: Partial<TrainingDatasetExportDependencies>;
  }[] = [
    { label: "unsigned legal gate", overrides: { signOff: null } },
    {
      label: "local APP_ENV",
      overrides: {
        loadProductionConfig: () =>
          parseProductionTrainingDatasetEnv({
            ...validEnvironment,
            APP_ENV: "local",
          }),
      },
    },
    {
      label: "staging project",
      overrides: {
        loadProductionConfig: () =>
          parseProductionTrainingDatasetEnv({
            ...validEnvironment,
            DATASET_DATABASE_URL:
              "postgresql://provena_dataset_reader_login.abcdefghijklmnopqrst:dataset-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require",
            SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
          }),
      },
    },
    {
      label: "local database URL",
      overrides: {
        loadProductionConfig: () =>
          parseProductionTrainingDatasetEnv({
            ...validEnvironment,
            DATASET_DATABASE_URL:
              "postgresql://provena_dataset_reader_login:fake-local-only@127.0.0.1:54322/postgres?sslmode=disable",
          }),
      },
    },
    {
      label: "owner login URL",
      overrides: {
        loadProductionConfig: () =>
          parseProductionTrainingDatasetEnv({
            ...validEnvironment,
            DATASET_DATABASE_URL: `postgresql://postgres.${productionTrainingDatasetProjectRef}:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
          }),
      },
    },
    {
      label: "wrong confirmed project",
      arguments_: (output) =>
        productionArguments(output, {
          "--confirm-project-ref": "abcdefghijklmnopqrst",
        }),
      overrides: {},
    },
    {
      label: "as_of inside the settle window",
      arguments_: (output) =>
        productionArguments(output, { "--as-of": "2026-10-14T12:00:00.000Z" }),
      overrides: {},
    },
    {
      label: "as_of before the first decision context",
      arguments_: (output) =>
        productionArguments(output, { "--as-of": "2026-10-11T00:00:00.000Z" }),
      overrides: {},
    },
  ];
  for (const { arguments_, label, overrides } of cases) {
    await withOutput(async (output) => {
      const database = fakeDatabase(productionKey);
      const run = dependencies(database, overrides);
      assert.equal(
        await runTrainingDatasetExportCli(
          (arguments_ ?? productionArguments)(output),
          run.value,
        ),
        1,
        label,
      );
      assert.deepEqual(run.errors, [failureLine], label);
      assert.equal(database.sessions, 0, label);
      assert.equal(existsSync(path.join(output, "release")), false, label);
    });
  }
});

test("refuses a live schema window or reader grants that differ from the checked ones", async () => {
  const widened = matchingInventory().map((row) =>
    row.name === "app.companies"
      ? { ...row, granted_columns: [...row.granted_columns, "slug"].sort() }
      : row,
  );
  for (const options of [
    { revision: "20261012150000" },
    { inventory: widened },
    { doorOutcome: "conflict" },
  ]) {
    await withOutput(async (output) => {
      const database = fakeDatabase(productionKey, options);
      const run = dependencies(database);
      assert.equal(
        await runTrainingDatasetExportCli(
          productionArguments(output),
          run.value,
        ),
        1,
      );
      assert.equal(run.productionConnects > 0, true);
      assert.deepEqual(run.errors, [
        options.doorOutcome === undefined
          ? failureLine
          : `${failureLine} The release door returned conflict.`,
      ]);
      assert.equal(
        existsSync(path.join(output, "release", "evidence.json")),
        false,
      );
    });
  }
});

test("exports, records and verifies a production release through injected fakes", async () => {
  await withOutput(async (output) => {
    const database = fakeDatabase(productionKey);
    const run = dependencies(database);
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      0,
    );
    assert.deepEqual(run.errors, []);
    assert.equal(run.localConnects, 0);
    assert.equal(run.productionConnects, 2);
    const root = path.join(output, "release");
    const verified = await verifyTrainingDatasetBundle(root);
    assert.equal(verified.manifest.dryRun, false);
    assert.equal(
      verified.manifest.sourceProjectRef,
      productionTrainingDatasetProjectRef,
    );
    assert.equal(verified.manifest.codeSha, productionConfig.appVersion);
    assert.equal(verified.evidence?.releaseId, uuid(0xfff));
    assert.equal(verified.evidence?.signOffReference, signOff.reference);
    assert.equal(database.doorCalls.length, 1);
    assert.equal(database.doorCalls[0]?.[0], uuid(0x901));
    assert.equal(database.doorCalls[0]?.[12], verified.manifestChecksum);
    assert.equal(
      verified.manifestChecksum,
      trainingDatasetManifestChecksum(
        readFileSync(path.join(root, "manifest.json"), "utf8"),
      ),
    );
    assert.ok(
      !database.statements.some((statement) =>
        statement.includes("set local role"),
      ),
    );
    const verifyOutput: string[] = [];
    assert.equal(
      await runTrainingDatasetVerifyCli(["--", root], {
        connectProduction: () => assert.fail("a local verify connects nowhere"),
        loadProductionConfig: () =>
          assert.fail("a local verify loads no configuration"),
        stderr: (message) => verifyOutput.push(message),
        stdout: (message) => verifyOutput.push(message),
      }),
      0,
    );
    assert.equal(verifyOutput[0], "Training dataset bundle verified.");
  });
});

test("dry-runs as the dataset reader, checks lineage parity, records nothing and repeats byte for byte", async () => {
  await withOutput(async (output) => {
    const checksums: string[] = [];
    const bytes: string[] = [];
    for (const name of ["first", "second"]) {
      const database = fakeDatabase(trainingDatasetDryRunPseudonymKey);
      const run = dependencies(database, {
        loadProductionConfig: () =>
          assert.fail("a dry run loads no production configuration"),
        signOff: null,
      });
      assert.equal(
        await runTrainingDatasetExportCli(
          dryRunArguments(path.join(output, name), acceptProjectionMismatch),
          run.value,
        ),
        0,
      );
      assert.equal(run.productionConnects, 0);
      assert.equal(database.doorCalls.length, 0);
      assert.ok(
        database.statements.includes("set local role provena_dataset_reader"),
      );
      assert.ok(
        database.statements.includes("-- training_dataset:lineage_page"),
      );
      const root = path.join(output, name, "dry-run");
      const verified = await verifyTrainingDatasetBundle(root);
      assert.equal(verified.manifest.dryRun, true);
      assert.equal(verified.manifest.sourceProjectRef, null);
      assert.equal(existsSync(path.join(root, "evidence.json")), false);
      checksums.push(verified.manifestChecksum);
      bytes.push(
        bundleFiles(root)
          .sort()
          .map((file) => readFileSync(path.join(root, file), "utf8"))
          .join("\u0000"),
      );
      assert.ok(
        run.output.includes(`manifest_checksum=${verified.manifestChecksum}`),
      );
      assert.ok(
        run.output.some((line) =>
          line.startsWith(
            "lineage_parity lineage=8 selected=7 recorded_after_as_of=1 missing_from_selection=0 unknown_to_lineage=0",
          ),
        ),
      );
    }
    assert.equal(checksums[0], checksums[1]);
    assert.equal(bytes[0], bytes[1]);
  });
});

test("fails a dry run whose selection disagrees with the lineage door", async () => {
  await withOutput(async (output) => {
    const database = fakeDatabase(trainingDatasetDryRunPseudonymKey, {
      mutate: (data) => {
        data.lineage.set(data.companies[0] ?? "", [uuid(0x501)]);
      },
    });
    const run = dependencies(database, { signOff: null });
    assert.equal(
      await runTrainingDatasetExportCli(
        dryRunArguments(output, acceptProjectionMismatch),
        run.value,
      ),
      1,
    );
    assert.deepEqual(run.errors, [failureLine]);
    assert.equal(existsSync(path.join(output, "dry-run")), false);
  });
});

test("applies consent, the projection guard, the calibration hold-out and person-disjoint eval", async () => {
  await withOutput(async (output) => {
    const database = fakeDatabase(productionKey);
    const run = dependencies(database);
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      0,
    );
    const root = path.join(output, "release");
    const { manifest } = await verifyTrainingDatasetBundle(root);
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(manifest.rowCounts).filter(
          ([, value]) => typeof value === "number",
        ),
      ),
      {
        calibrationHoldOutDecisions: 1,
        companiesDeniedAtSnapshot: 1,
        decisionsExcludedByConsent: 1,
        decisionsRecordedAfterAsOf: 1,
        decisionsSelected: 7,
        evalDroppedForPersonOverlap: 1,
        excludedCompanyCount: 1,
        labelsExcludedByConsent: 0,
        outcomeRowsExcludedByConsent: 1,
        personCrossSplitOverlap: 1,
        profilesRedacted: 0,
        projectionVersionMismatch: 1,
        protectedWordingRouted: 2,
        rootIncompleteDecisions: 0,
        samplesExcludedByConsent: 1,
        titlesGeneralized: 8,
        tuplesSuppressed: 4,
      },
    );
    const decisions = readJsonl(root, "tables/decisions.jsonl");
    assert.deepEqual(decisions.map((row) => row.split).sort(), [
      "eval",
      "train",
      "train",
    ]);
    assert.deepEqual(
      (manifest.selection.includedCompanyPseudonyms as unknown[]).length,
      1,
    );

    // Calibration pairs never reach train or eval.
    const results = readJsonl(root, "tables/results.jsonl");
    const samples = readJsonl(root, "calibration/samples.jsonl");
    assert.equal(samples.length, 1);
    assert.ok(samples.every((row) => row.split === "calibration"));
    const samplePairs = new Set(
      samples.map((row) => `${String(row.role_id)}|${String(row.person_id)}`),
    );
    assert.deepEqual(
      results.filter((row) =>
        samplePairs.has(`${String(row.role_id)}|${String(row.person_id)}`),
      ),
      [],
    );
    assert.deepEqual(
      readJsonl(root, "calibration/labels.jsonl").map((row) => row.note),
      [null],
    );

    // Every eval person is absent from train.
    const trainPeople = new Set(
      results
        .filter((row) => row.split === "train")
        .map((row) => row.person_id),
    );
    assert.ok(
      results
        .filter((row) => row.split === "eval")
        .every((row) => !trainPeople.has(row.person_id)),
    );

    // An outcome recorded while its Company's consent was off is dropped.
    assert.equal(readJsonl(root, "tables/state_events.jsonl").length, 1);
    assert.equal(readJsonl(root, "partitions/splits.jsonl").length, 2);
  });
});

test("writes no never-written column, no personal data and no name, and prints counts only", async () => {
  await withOutput(async (output) => {
    const database = fakeDatabase(productionKey);
    const run = dependencies(database);
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      0,
    );
    const root = path.join(output, "release");
    const neverWritten = trainingDatasetNeverWrittenColumns(classification);
    const files = bundleFiles(root).filter((file) => file.endsWith(".jsonl"));
    assert.ok(files.includes(trainingDatasetAuditPath));
    let rows = 0;
    for (const file of files) {
      const forbidden = new Set(
        neverWritten
          .filter((qualified) =>
            classification.tables.some(
              (table) =>
                table.output === file && qualified.startsWith(`${table.name}.`),
            ),
          )
          .map((qualified) => qualified.slice(qualified.lastIndexOf(".") + 1)),
      );
      for (const row of readJsonl(root, file)) {
        rows += 1;
        for (const key of Object.keys(row)) {
          assert.equal(
            forbidden.has(key) || key.startsWith("selection_"),
            false,
            `${file}: ${key}`,
          );
        }
        assert.deepEqual(findTrainingDatasetPersonalData(row), [], file);
      }
    }
    assert.ok(rows > 20);
    const bundle = [...files, "manifest.json", "evidence.json"]
      .map((file) => readFileSync(path.join(root, file), "utf8"))
      .join("\n")
      .toLowerCase();
    for (const token of [
      ...nameTokens,
      ...clientNames,
      "lisbon",
      "linkedin",
      "@",
    ]) {
      assert.equal(bundle.includes(token.toLowerCase()), false, token);
    }
    for (const id of [
      ...Object.values(database.data.people),
      database.data.trainRole,
    ]) {
      assert.equal(bundle.includes(id), false);
    }
    // The audit partition keeps protected evidence out of features.
    const audit = readJsonl(root, trainingDatasetAuditPath);
    assert.ok(audit.some((row) => row.kind === "rule"));
    assert.ok(audit.some((row) => row.kind === "evidence"));
    assert.equal(bundle.includes('"inferredgender":"female"'), true);
    for (const row of readJsonl(root, "tables/results.jsonl")) {
      assert.doesNotMatch(JSON.stringify(row), /female|graduationYear":2012/u);
    }

    const printed = [...run.output, ...run.errors].join("\n");
    assert.doesNotMatch(printed, uuidShape);
    assert.doesNotMatch(printed, /@|https?:|\/\//u);
    for (const token of [...nameTokens, ...clientNames]) {
      assert.equal(printed.includes(token), false, token);
    }
  });
});

test("refuses a judge run citing anything but a profile snapshot", async () => {
  await withOutput(async (output) => {
    const database = fakeDatabase(productionKey, {
      mutate: (data) => {
        const source = data.tables.ai_run_sources?.[0];
        if (source !== undefined) source.source_type = "sourcing_chat_turn";
      },
    });
    const run = dependencies(database);
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      1,
    );
    assert.deepEqual(run.errors, [failureLine]);
    assert.equal(database.doorCalls.length, 0);
  });
});

test("rejects a written row carrying a never-written column", () => {
  assert.throws(
    () =>
      assertNoNeverWrittenColumns(classification, [
        {
          lines: ['{"id":"x","name":"Lumen Freight"}'],
          path: "tables/companies.jsonl",
        },
      ]),
    /never-written/u,
  );
  assert.throws(
    () =>
      assertNoNeverWrittenColumns(classification, [
        {
          lines: ['{"id":"x","recorded_at":"2026-10-12"}'],
          path: "tables/decisions.jsonl",
        },
      ]),
    /never-written/u,
  );
  assert.equal(
    assertNoNeverWrittenColumns(classification, [
      {
        lines: ['{"id":"x","status":"active"}'],
        path: "tables/companies.jsonl",
      },
    ]),
    1,
  );
});

/** The Exa-era shapes of the decision at `id`: evidence v7, context v3, profile v5. */
function makeExaShaped(data: ReturnType<typeof fixture>, id: number): void {
  const evidence = {
    closeness: 0.9,
    evaluatorVersion: 2,
    judgement: { state: "none" },
    profileSchemaVersion: 5,
    provider: "exa",
    requirements: [
      {
        closeness: 0.5,
        evidence: { employer: "Northwind Systems", months: 30 },
        id: "ex-employer",
        judgement: null,
        status: "met",
      },
    ],
    schemaVersion: 7,
  };
  const result = data.tables.sourcing_run_results?.find(
    (row) => row.id === uuid(id + 0x100),
  );
  const evaluation = data.tables.candidate_evaluations?.find(
    (row) => row.id === uuid(id + 0x300),
  );
  if (result === undefined || evaluation === undefined) assert.fail("row");
  result.code_checklist_evidence_json = evidence;
  evaluation.checklist_evidence_json = evidence;
  const decision = data.decisions.find((row) => row.id === uuid(id));
  if (decision === undefined) assert.fail("decision");
  decision.decision_context_json = {
    band: "match",
    cardOrdinal: 2,
    cardsShown: 4,
    dialogOpenMs: null,
    dwellMs: 3100,
    firstReasonCode: "domain_fit",
    promptVersionId: uuid(0x802),
    schemaVersion: 3,
    turnId: uuid(0x803),
    view: "chat",
  };
  const profile = data.tables.person_profile_snapshots?.find(
    (row) => row.id === result.profile_snapshot_id,
  );
  if (profile === undefined) assert.fail("profile");
  profile.provider = "exa";
  profile.profile_schema_version = 5;
  profile.profile_json = {
    currentCompanyName: "Northwind Systems",
    currentEmployment: [
      {
        employerName: "Northwind Systems",
        endDate: null,
        location: "Lisbon, Portugal",
        providerCompanyId: "exa-company-42",
        startDate: { precision: "month", value: "2021-03" },
        title: "Staff Engineer",
      },
    ],
    currentTitle: "Staff Engineer",
    exaPersonId: "exa-person-1",
    firstName: "Tobias",
    fullName: "Tobias Wainwright",
    linkedinUrl: "https://www.linkedin.com/in/synthetic-person",
    location: "Lisbon, Portugal",
    observedAt: "2026-10-01T08:00:00.000Z",
    pastEmployment: [],
    schemaVersion: 5,
    schools: [
      {
        degree: "BSc Computer Science",
        endYear: 2014,
        name: "University of Porto",
        startYear: 2010,
      },
    ],
  };
  for (const run of data.tables.sourcing_runs ?? []) {
    if (run.id === result.sourcing_run_id) run.source = "exa_search";
  }
  for (const version of data.tables.strategy_versions ?? []) {
    if (version.id !== result.strategy_version_id) continue;
    version.filters_json = {
      definitions: [],
      kind: "checklist",
      notes: { answers: [], assumptions: [] },
      queryPlan: {
        schemaVersion: 1,
        variants: [
          { numResults: 25, query: "staff payments engineers in Lisbon" },
          { numResults: 10, query: "platform leads at freight software firms" },
        ],
      },
      ranking: [],
      requirements: [],
      schemaVersion: 2,
    };
  }
}

test("exports a Crust-era decision and an Exa-era decision side by side", async () => {
  await withOutput(async (output) => {
    const database = fakeDatabase(productionKey, {
      mutate: (data) => makeExaShaped(data, 0x505),
    });
    const run = dependencies(database);
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      0,
    );
    assert.deepEqual(run.errors, []);
    const root = path.join(output, "release");
    const { manifest } = await verifyTrainingDatasetBundle(root);
    assert.equal(manifest.rowCounts.decisionsSelected, 7);

    const pseudonym = (scope: "review_action", id: string) =>
      trainingDatasetHmac(productionKey)(`${scope}:${id}`).slice(0, 32);
    const decisions = readJsonl(root, "tables/decisions.jsonl");
    const crustDecision = decisions.find(
      (row) => row.id === pseudonym("review_action", uuid(0x501)),
    );
    const exaDecision = decisions.find(
      (row) => row.id === pseudonym("review_action", uuid(0x505)),
    );
    assert.ok(crustDecision);
    assert.ok(exaDecision);
    assert.equal(decisions.length, 3);
    assert.equal((crustDecision.decision_context_json as Row).schemaVersion, 1);
    const context = exaDecision.decision_context_json as Row;
    assert.deepEqual(Object.keys(context), [
      "schemaVersion",
      "view",
      "turnId",
      "cardOrdinal",
      "cardsShown",
      "band",
      "promptVersionId",
      "dwellMs",
      "dialogOpenMs",
      "firstReasonCode",
    ]);
    assert.match(String(context.turnId), /^[0-9a-f]{32}$/u);
    assert.match(String(context.promptVersionId), /^[0-9a-f]{32}$/u);

    const evidenceVersions = (file: string, column: string) =>
      readJsonl(root, file)
        .map((row) => (row[column] as Row).schemaVersion)
        .sort();
    assert.deepEqual(
      evidenceVersions("tables/results.jsonl", "code_checklist_evidence_json"),
      [6, 6, 7],
    );
    const evaluationRows = readJsonl(root, "tables/evaluations.jsonl");
    const exaEvaluation = evaluationRows.find(
      (row) => (row.checklist_evidence_json as Row).schemaVersion === 7,
    );
    assert.deepEqual(
      {
        profileSchemaVersion: (exaEvaluation?.checklist_evidence_json as Row)
          .profileSchemaVersion,
        provider: (exaEvaluation?.checklist_evidence_json as Row).provider,
      },
      { profileSchemaVersion: 5, provider: "exa" },
    );

    const profiles = readJsonl(root, "tables/profiles.jsonl");
    assert.deepEqual(profiles.map((row) => row.provider).sort(), [
      "crust",
      "crust",
      "crust",
      "exa",
    ]);
    const exaProfile = profiles.find((row) => row.provider === "exa");
    const employment = (exaProfile?.profile_json as Row)
      .currentEmployment as Row[];
    const employerPseudonym = (key: string) =>
      trainingDatasetHmac(productionKey)(`employer:text:${key}`).slice(0, 32);
    assert.equal(
      employment[0]?.employerKey,
      employerPseudonym("exa:exa-company-42"),
    );
    assert.equal(
      ((exaProfile?.profile_json as Row).schools as Row[])[0]?.degree,
      "BSc Computer Science",
    );
    const crustProfile = profiles.find((row) => row.provider === "crust");
    assert.equal(
      ((crustProfile?.profile_json as Row).currentEmployment as Row[])[0]
        ?.employerKey,
      employerPseudonym("crust:42"),
    );

    const runs = readJsonl(root, "tables/runs.jsonl");
    assert.ok(runs.some((row) => row.source === "exa_search"));
    assert.ok(runs.every((row) => row.cost_micro_usd === 0));
    assert.ok(runs.every((row) => "cost_cap_micro_usd" in row));
    const audit = readJsonl(root, trainingDatasetAuditPath);
    const queryPlans = audit.filter((row) => row.kind === "query_plan");
    assert.deepEqual(
      queryPlans.map((row) => row.query_plan),
      [{ numResults: [25, 10], variantCount: 2 }],
    );
    assert.doesNotMatch(
      readFileSync(path.join(root, "tables/strategy_versions.jsonl"), "utf8"),
      /payments engineers in Lisbon/u,
    );
  });
});

/** Drops the protected requirement, so a version is protected only by its wording. */
function withoutProtectedRequirement(data: ReturnType<typeof fixture>): void {
  for (const version of data.tables.strategy_versions ?? []) {
    const spec = version.filters_json as Row;
    spec.requirements = (spec.requirements as Row[]).filter(
      (requirement) => requirement.id !== "female-only",
    );
  }
  for (const result of data.tables.sourcing_run_results ?? []) {
    result.code_checklist_evidence_json = null;
  }
  for (const evaluation of data.tables.candidate_evaluations ?? []) {
    evaluation.checklist_evidence_json = null;
  }
  for (const version of data.tables.strategy_versions ?? []) {
    (version.filters_json as Row).notes = { assumptions: [] };
  }
}

test("exports harmless prompt text through the free-text gate", async () => {
  await withOutput(async (output) => {
    const run = dependencies(
      fakeDatabase(productionKey, { mutate: withoutProtectedRequirement }),
    );
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      0,
    );
    const root = path.join(output, "release");
    const versions = readJsonl(root, "tables/strategy_versions.jsonl");
    assert.deepEqual(versions.map((row) => row.prompt_text).sort(), [
      "Find payments platform engineers",
      null,
    ]);
    assert.equal(
      readJsonl(root, trainingDatasetAuditPath).filter(
        (row) => row.kind === "protected_wording",
      ).length,
      0,
    );
  });
});

const protectedWording = /female|woman|women|under 2\d|under 3\d|young/iu;

function auditOnlyWording(root: string): Row[] {
  const files = bundleFiles(root).filter((file) => file.endsWith(".jsonl"));
  for (const file of files.filter(
    (name) => name !== trainingDatasetAuditPath,
  )) {
    assert.doesNotMatch(
      readFileSync(path.join(root, file), "utf8"),
      protectedWording,
      file,
    );
  }
  return readJsonl(root, trainingDatasetAuditPath).filter(
    (row) => row.kind === "protected_wording",
  );
}

test("keeps age and gender wording of a protected persona in the audit partition only", async () => {
  await withOutput(async (output) => {
    const run = dependencies(
      fakeDatabase(productionKey, {
        mutate: (data) => {
          for (const version of data.tables.strategy_versions ?? []) {
            version.prompt_text =
              "Senior engineers under 28, female, from Acme";
            const spec = version.filters_json as Row;
            spec.notes = {
              answers: ["Women preferred"],
              assumptions: ["Candidates under 30 fit the team"],
            };
          }
        },
      }),
    );
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      0,
    );
    const root = path.join(output, "release");
    const routed = auditOnlyWording(root);
    assert.deepEqual([...new Set(routed.map((row) => row.source))].sort(), [
      "notes.answers.0",
      "notes.assumptions.0",
      "prompt_text",
    ]);
    assert.ok(
      routed.some((row) =>
        String(row.text).includes("Senior engineers under 28"),
      ),
    );
    for (const version of readJsonl(root, "tables/strategy_versions.jsonl")) {
      assert.equal(version.prompt_text, null);
    }
    const { manifest } = await verifyTrainingDatasetBundle(root);
    assert.equal(manifest.rowCounts.protectedWordingRouted, routed.length);
  });
});

test("routes protected wording from every other free-text column to audit and counts it", async () => {
  // Whatever the matcher's list is today, at least one of these must hit.
  const wording = [
    "Candidate is too old for the team",
    "Only candidates under 28",
    "Female candidates preferred",
    "Young energetic women",
  ].find((candidate) =>
    queryPlanMentionsProtectedAttribute({ variants: [{ query: candidate }] }),
  );
  assert.ok(
    wording !== undefined,
    "the matcher recognises none of the samples",
  );
  await withOutput(async (output) => {
    const run = dependencies(
      fakeDatabase(productionKey, {
        mutate: (data) => {
          for (const [table, column] of [
            ["criterion_evaluations", "explanation"],
            ["feedback_events", "reason_text"],
            ["sourcing_sample_labels", "note"],
            ["criterion_verdict_corrections", "note"],
            ["candidate_evaluations", "ranking_reason"],
          ] as const) {
            for (const row of data.tables[table] ?? []) row[column] = wording;
          }
        },
      }),
    );
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      0,
    );
    const root = path.join(output, "release");
    for (const file of bundleFiles(root).filter(
      (name) => name.endsWith(".jsonl") && name !== trainingDatasetAuditPath,
    )) {
      assert.equal(
        readFileSync(path.join(root, file), "utf8").includes(wording),
        false,
        file,
      );
    }
    const routed = readJsonl(root, trainingDatasetAuditPath).filter(
      (row) => row.kind === "protected_wording",
    );
    const sources = new Set(routed.map((row) => String(row.source)));
    for (const source of [
      "app.criterion_evaluations.explanation",
      "app.feedback_events.reason_text",
      "app.sourcing_sample_labels.note",
      "app.criterion_verdict_corrections.note",
      "app.candidate_evaluations.ranking_reason",
    ]) {
      assert.ok(sources.has(source), source);
    }
    assert.ok(
      routed
        .filter((row) => String(row.source).startsWith("app."))
        .every((row) => /^[0-9a-f]{32}$/u.test(String(row.row_id))),
    );
    assert.ok(routed.some((row) => row.text === wording));
    const { manifest } = await verifyTrainingDatasetBundle(root);
    assert.ok(
      Number(manifest.rowCounts.protectedWordingRouted) >= routed.length,
    );
    assert.equal(
      Number(manifest.rowCounts.protectedWordingRouted),
      routed.length,
    );
  });
});

test("routes wording the matcher hits even when no requirement is protected", async () => {
  await withOutput(async (output) => {
    const run = dependencies(
      fakeDatabase(productionKey, {
        mutate: (data) => {
          withoutProtectedRequirement(data);
          for (const version of data.tables.strategy_versions ?? []) {
            version.prompt_text = "Looking for women engineers";
            const spec = version.filters_json as Row;
            spec.ranking = [{ text: "Young and hungry" }];
            spec.notes = { assumptions: ["Under 30 is fine"] };
            const requirements = spec.requirements as Row[];
            const judgement = requirements.find(
              (requirement) => requirement.id === "judgement-1",
            );
            if (judgement !== undefined) {
              judgement.label = "Female leadership";
            }
          }
          for (const criterion of data.tables.strategy_criteria ?? []) {
            criterion.label = "Female role models";
          }
        },
      }),
    );
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      0,
    );
    const root = path.join(output, "release");
    const sources = new Set(auditOnlyWording(root).map((row) => row.source));
    for (const source of [
      "prompt_text",
      "ranking.0.text",
      "notes.assumptions.0",
      "app.strategy_criteria.label",
    ]) {
      assert.ok(sources.has(source), source);
    }
    assert.ok([...sources].some((source) => String(source).endsWith(".label")));
  });
});

test("fails naming the count when a judge run uses an unaccepted projection, and records the flag when it is passed", async () => {
  await withOutput(async (output) => {
    const run = dependencies(fakeDatabase(productionKey));
    assert.equal(
      await runTrainingDatasetExportCli(
        productionArguments(output, { [acceptProjectionMismatch]: null }),
        run.value,
      ),
      1,
    );
    assert.deepEqual(run.errors, [
      `${failureLine} 1 decisions were judged under a projection version outside [1]; pass --accept-projection-mismatch to export without them.`,
    ]);
    assert.equal(existsSync(path.join(output, "release")), false);
  });
  await withOutput(async (output) => {
    const database = fakeDatabase(productionKey);
    const run = dependencies(database);
    assert.equal(
      await runTrainingDatasetExportCli(productionArguments(output), run.value),
      0,
    );
    const { manifest, evidence } = await verifyTrainingDatasetBundle(
      path.join(output, "release"),
    );
    assert.equal(manifest.formatVersion, 2);
    if (manifest.formatVersion === 2) {
      assert.equal(manifest.acceptProjectionMismatch, true);
      assert.deepEqual(manifest.projectionVersions, [1]);
    }
    assert.equal(manifest.selection.acceptProjectionMismatch, true);
    assert.deepEqual(manifest.selection.projectionVersions, [1]);
    assert.equal(manifest.rowCounts.projectionVersionMismatch, 1);
    assert.equal(evidence?.rowCounts.projectionVersionMismatch, 1);
    const recorded = JSON.parse(String(database.doorCalls[0]?.[10])) as Row;
    assert.equal(recorded.acceptProjectionMismatch, true);
    assert.ok(
      run.output.includes("projection versions=1 accept_mismatch=true"),
    );
  });
});

test("fails a production export and a dry run when a terminal decision has no root", async () => {
  for (const dryRun of [false, true]) {
    await withOutput(async (output) => {
      const database = fakeDatabase(
        dryRun ? trainingDatasetDryRunPseudonymKey : productionKey,
        { rootIncomplete: 2 },
      );
      const run = dependencies(database, { signOff: dryRun ? null : signOff });
      assert.equal(
        await runTrainingDatasetExportCli(
          dryRun
            ? dryRunArguments(output, acceptProjectionMismatch)
            : productionArguments(output),
          run.value,
        ),
        1,
      );
      assert.deepEqual(run.errors, [
        `${failureLine} 2 terminal decisions are missing a result, run, strategy version, Candidacy or Role row.`,
      ]);
      assert.equal(database.doorCalls.length, 0);
      assert.equal(existsSync(path.join(output, "release")), false);
      assert.equal(existsSync(path.join(output, "dry-run")), false);
    });
  }
});

test("names the code of a stored shape the export does not recognise and nothing else", async () => {
  const cases: {
    code: string;
    mutate: (data: ReturnType<typeof fixture>) => void;
  }[] = [
    {
      code: "unrecognized_decision_context",
      mutate: (data) => {
        const decision = data.decisions[0];
        if (decision !== undefined) {
          decision.decision_context_json = { schemaVersion: 9 };
        }
      },
    },
    {
      code: "unrecognized_checklist_evidence",
      mutate: (data) => {
        const result = data.tables.sourcing_run_results?.[0];
        if (result !== undefined) {
          result.code_checklist_evidence_json = {
            requirements: [],
            schemaVersion: 8,
          };
        }
      },
    },
    {
      code: "unrecognized_strategy_filters",
      mutate: (data) => {
        const version = data.tables.strategy_versions?.[0];
        if (version !== undefined) {
          version.filters_json = {
            ...(version.filters_json as Row),
            surprise: "Lumen Freight",
          };
        }
      },
    },
    {
      code: "unrecognized_profile_schema",
      mutate: (data) => {
        const profile = data.tables.person_profile_snapshots?.[0];
        if (profile !== undefined) {
          profile.profile_json = { schemaVersion: 6 };
        }
      },
    },
  ];
  for (const { code, mutate } of cases) {
    await withOutput(async (output) => {
      const run = dependencies(fakeDatabase(productionKey, { mutate }));
      assert.equal(
        await runTrainingDatasetExportCli(
          productionArguments(output),
          run.value,
        ),
        1,
        code,
      );
      assert.deepEqual(run.errors, [
        `${failureLine} A stored row has a shape the export does not recognise (${code}).`,
      ]);
      assert.equal(existsSync(path.join(output, "release")), false, code);
    });
  }
});
