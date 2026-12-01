import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  buildAutonomousSourcingRolePersonaWriterInput,
  emptyAutonomousSourcingPersonaSearchHints,
  priceOpenAiRun,
  resolveAutonomousSourcingRolePersonaWriterAnswer,
  systemAiRunClock,
  type AutonomousSourcingPersonaRunInputs,
  type AutonomousSourcingPersonaSearchHints,
  type AutonomousSourcingRolePersonaWriterAgentOutcome,
  type AutonomousSourcingRolePersonaWriterAgentPort,
  type AutonomousSourcingRolePersonaWriterRefusal,
  type AutonomousSourcingRolePersonaWriterRepair,
} from "@provena/application";
import type {
  AutonomousSourcingBrief,
  AutonomousSourcingRolePersonaSpec,
} from "@provena/domain";

import { localSupabaseIdentity } from "../database/supabase-identity.js";
import { readLocalAiCanaryCredential } from "./ai-account-canary-system.js";

/**
 * PRO-784. The hand check of the persona writer: five synthetic roles, each with the offered
 * companies, lessons, current personas and hints a round would give it, and in plain words the
 * grouping a reviewer should expect. Preview (the default, `pnpm local:ai:persona-writer:eval`)
 * builds each role's model input through the application's own builder and prints what the model
 * would be given, with no network, no database and no credential.
 *
 * Record (`-- record --confirm-reviewed-pro-784 <exact current commit sha>`) calls the real adapter
 * with the reviewed prompt from the migration: at most two calls for each role, the second only
 * when code refused the first answer, and a hard USD cap over the whole run that stops it before a
 * call whose worst case would pass it. It refuses a commit that is not the current one and a tree
 * whose tracked files differ from it. Each answer is resolved by the same code a run uses, and the
 * result of each role is saved as it finishes to a gitignored file named by the commit, holding
 * the refused places, the personas written and the companies left uncovered by name, never an id.
 * A recording is the owner's step, with the cap and the commit named; it is not a merge gate and
 * CI never runs it. The key is read only by `readLocalAiCanaryCredential`.
 */

export const personaWriterEvalScratchDirectoryName =
  ".provena-local-persona-writer-eval";
export const personaWriterEvalUsdCap = 4;
/** The most one call can cost: the writer's own reserve, 400,000 millionths of a dollar. */
export const personaWriterEvalCallWorstCaseUsd = 0.4;

const migrationFile = "20261129133957_autonomous_sourcing_persona_writer.sql";
const promptTag = "$autonomous_sourcing_role_personas_prompt_v1$";

type EvalCompany = Readonly<{
  domain: string;
  group: "market" | "member" | "mentioned" | "recommended";
  name: string;
  reason: string;
}>;

type EvalPersona = Readonly<{
  held: boolean;
  label: string;
  numbers: Readonly<Record<string, number>>;
  rationale: string;
  spec: Readonly<{
    currentEmployers: readonly string[];
    educationLevel: AutonomousSourcingRolePersonaSpec["educationLevel"];
    employment: AutonomousSourcingRolePersonaSpec["employment"];
    experienceYears: Readonly<{ max: number | null; min: number }>;
    locations: readonly string[];
    minTenureMonths: number;
    pastEmployers: readonly string[];
    titles: readonly string[];
  }>;
}>;

export type PersonaWriterEvalRole = Readonly<{
  brief: AutonomousSourcingBrief;
  companies: readonly EvalCompany[];
  expectation: string;
  hints: AutonomousSourcingPersonaSearchHints | null;
  id: string;
  lessons: readonly string[];
  limits: Readonly<{
    companyPool: number;
    personasMax: number;
    sourceCompaniesMax: number;
  }>;
  personas: readonly EvalPersona[];
  title: string;
}>;

export type PersonaWriterEvalFixture = Readonly<{
  roles: readonly PersonaWriterEvalRole[];
  schemaVersion: 1;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The fixture, checked far enough that a damaged file is refused before anything is built. */
export function parsePersonaWriterEvalFixture(
  value: unknown,
): PersonaWriterEvalFixture {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.roles) ||
    value.roles.length !== 5
  ) {
    throw new Error("The persona writer evaluation fixture is not valid.");
  }
  const ids = new Set<string>();
  for (const role of value.roles as unknown[]) {
    if (
      !isRecord(role) ||
      typeof role.id !== "string" ||
      typeof role.title !== "string" ||
      typeof role.expectation !== "string" ||
      !isRecord(role.brief) ||
      !isRecord(role.limits) ||
      !Array.isArray(role.companies) ||
      role.companies.length < 15 ||
      role.companies.length > 40 ||
      !Array.isArray(role.lessons) ||
      !Array.isArray(role.personas) ||
      ids.has(role.id)
    ) {
      throw new Error("A role of the persona writer evaluation is not valid.");
    }
    ids.add(role.id);
    const names = new Set(
      (role.companies as { name: string }[]).map((company) => company.name),
    );
    if (names.size !== role.companies.length) {
      throw new Error(`Role ${role.id} offers a company twice.`);
    }
    for (const persona of role.personas as {
      spec: { currentEmployers: string[]; pastEmployers: string[] };
    }[]) {
      for (const name of [
        ...persona.spec.currentEmployers,
        ...persona.spec.pastEmployers,
      ]) {
        if (!names.has(name)) {
          throw new Error(`Role ${role.id} names a company it does not offer.`);
        }
      }
    }
  }
  return value as unknown as PersonaWriterEvalFixture;
}

/** A fixed id for a synthetic row, so a preview and a recording build the same refs. */
function syntheticId(role: number, kind: number, index: number): string {
  const hex = (value: number, length: number) =>
    value.toString(16).padStart(length, "0");
  return `00000000-0000-4000-8000-${hex(role, 4)}${hex(kind, 4)}${hex(index, 4)}`;
}

/** The inputs a begin door would return for one role, built from the fixture. */
export function personaRunInputsOf(
  role: PersonaWriterEvalRole,
  roleIndex: number,
): AutonomousSourcingPersonaRunInputs {
  const roleId = syntheticId(roleIndex + 1, 1, 0);
  const companyId = (name: string): string => {
    const found = role.companies.findIndex((company) => company.name === name);
    return syntheticId(roleIndex + 1, 2, found + 1);
  };
  return {
    brief: {
      ...role.brief,
      role: {
        companyId: syntheticId(roleIndex + 1, 3, 0),
        id: roleId,
        title: role.title,
      },
    },
    briefId: syntheticId(roleIndex + 1, 4, 0),
    cycleId: syntheticId(roleIndex + 1, 5, 0),
    learningsVersionId:
      role.lessons.length === 0 ? null : syntheticId(roleIndex + 1, 6, 0),
    lessons: role.lessons.map((text, index) => ({
      origin: "agent" as const,
      ref: `l${String(index + 1)}`,
      text,
    })),
    limits: role.limits,
    personas: role.personas.map((persona, index) => ({
      held: persona.held,
      label: persona.label,
      numbers: persona.numbers as never,
      personaId: syntheticId(roleIndex + 1, 7, index + 1),
      rationale: persona.rationale,
      spec: {
        currentEmployers: persona.spec.currentEmployers.map(companyId),
        educationLevel: persona.spec.educationLevel,
        employment: persona.spec.employment,
        experienceYears: persona.spec.experienceYears,
        locations: persona.spec.locations,
        minTenureMonths: persona.spec.minTenureMonths,
        pastEmployers: persona.spec.pastEmployers.map(companyId),
        schemaVersion: 2 as const,
        titles: persona.spec.titles,
      },
      versionId: syntheticId(roleIndex + 1, 8, index + 1),
      versionNumber: 1,
    })),
    previousUncovered: [],
    roleId,
    runId: syntheticId(roleIndex + 1, 9, 0),
    targetCompanies: role.companies
      .slice(0, role.limits.companyPool)
      .map((company, index) => ({
        domain: company.domain,
        listPosition: index + 1,
        name: company.name,
        providerCompanyId: null,
        sources: [{ reason: company.reason, sourceGroup: company.group }],
        targetCompanyId: companyId(company.name),
      })),
    trigger: "first",
  };
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

export type EvalArguments =
  | Readonly<{ mode: "preview" }>
  | Readonly<{ commit: string; mode: "record" }>
  | Readonly<{ message: string; mode: "usage" }>;

const usageText =
  "Usage: pnpm local:ai:persona-writer:eval [-- preview | record --confirm-reviewed-pro-784 <exact current commit sha>]";

export function parseEvalArguments(argv: readonly string[]): EvalArguments {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  if (args.length === 0 || (args.length === 1 && args[0] === "preview")) {
    return { mode: "preview" };
  }
  if (
    args.length === 3 &&
    args[0] === "record" &&
    args[1] === "--confirm-reviewed-pro-784" &&
    /^[0-9a-f]{40}$/u.test(args[2] ?? "")
  ) {
    return { commit: args[2]!, mode: "record" };
  }
  return { message: usageText, mode: "usage" };
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export function previewLines(fixture: PersonaWriterEvalFixture): string[] {
  const lines = [
    "Persona writer evaluation: preview. Nothing is called and nothing is written.",
    `Record with: pnpm local:ai:persona-writer:eval -- record --confirm-reviewed-pro-784 <exact current commit sha> (hard cap ${String(personaWriterEvalUsdCap)} USD, at most two calls for each role).`,
  ];
  for (const [index, role] of fixture.roles.entries()) {
    const built = buildAutonomousSourcingRolePersonaWriterInput(
      personaRunInputsOf(role, index),
      role.hints ?? emptyAutonomousSourcingPersonaSearchHints,
      null,
      null,
      [],
    );
    const held = role.personas.filter((persona) => persona.held).length;
    lines.push(
      "",
      `${role.id}: ${role.title}`,
      `  offered ${String(built.request.targetCompanies.length)} companies in ${String(new Set(role.companies.map((company) => company.group)).size)} groups; ${String(role.lessons.length)} lessons; ${String(role.personas.length)} personas (${String(held)} held); hints ${role.hints === null ? "none" : "present"}; up to ${String(role.limits.personasMax)} personas of up to ${String(role.limits.sourceCompaniesMax)} companies`,
      `  input ${String(JSON.stringify(built.request).length)} characters; withheld by the screen: ${String(built.counts.textsDropped)} texts, ${String(built.counts.hintsDropped)} hints`,
      `  expected: ${role.expectation}`,
    );
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Record
// ---------------------------------------------------------------------------

export type ReviewedWriterPrompt = Readonly<{
  effort: "medium";
  jsonSchema: unknown;
  model: string;
  template: string;
}>;

export type PersonaWriterEvalDependencies = Readonly<{
  codeMatches: (commit: string) => boolean;
  commit: () => string;
  createWriter: (
    apiKey: string,
  ) => Promise<AutonomousSourcingRolePersonaWriterAgentPort>;
  credential: () => Promise<string>;
  fixture: () => PersonaWriterEvalFixture;
  log: (line: string) => void;
  now: () => Date;
  prompt: () => ReviewedWriterPrompt;
  scratchDirectory: string;
  usdCap?: number;
  writeFile: (filePath: string, text: string) => void;
}>;

export type PersonaWriterEvalOutcome =
  | Readonly<{
      calls: number;
      outcome: "completed";
      resultPath: string;
      spentUsd: number;
    }>
  | Readonly<{
      calls: number;
      message: string;
      outcome: "aborted";
      resultPath: string | null;
      spentUsd: number;
    }>;

type RoleResult = {
  attempts: {
    accepted: boolean;
    costUsd: number;
    failure: string | null;
    refusals: readonly AutonomousSourcingRolePersonaWriterRefusal[];
  }[];
  expectation: string;
  personas: {
    companies: string[];
    label: string;
    rationale: string;
    titles: string[];
  }[];
  retired: string[];
  roleId: string;
  uncovered: string[];
};

function refused(message: string): PersonaWriterEvalOutcome {
  return {
    calls: 0,
    message,
    outcome: "aborted",
    resultPath: null,
    spentUsd: 0,
  };
}

/** The template and schema as the migration seeds them, read from its prompt block. */
export function reviewedWriterPromptFrom(
  migration: string,
): ReviewedWriterPrompt {
  const block = migration
    .split(`do ${promptTag}`)[1]
    ?.split(`${promptTag};`)[0];
  const template = block?.match(/\$prompt\$([\s\S]*?)\$prompt\$/u)?.[1];
  const schema = block?.match(/\$schema\$([\s\S]*?)\$schema\$/u)?.[1];
  if (
    block === undefined ||
    template === undefined ||
    schema === undefined ||
    !block.includes(
      "'openai', 'gpt-6-sol', new_prompt, new_schema, new_schema_hash, 'medium'",
    )
  ) {
    throw new Error("The migration does not hold the reviewed prompt block.");
  }
  return {
    effort: "medium",
    jsonSchema: JSON.parse(schema) as unknown,
    model: "gpt-6-sol",
    template,
  };
}

export async function recordPersonaWriterEval(
  args: Extract<EvalArguments, { mode: "record" }>,
  dependencies: PersonaWriterEvalDependencies,
): Promise<PersonaWriterEvalOutcome> {
  const commit = dependencies.commit();
  if (commit !== args.commit) {
    return refused(
      `Refusing to record: the confirmed commit ${args.commit} does not match the current commit ${commit}.`,
    );
  }
  if (!dependencies.codeMatches(args.commit)) {
    return refused(
      "Refusing to record: tracked files differ from the confirmed commit. Commit or discard them first, so the recording names the code that produced it.",
    );
  }
  let prompt: ReviewedWriterPrompt;
  try {
    prompt = dependencies.prompt();
  } catch {
    return refused(
      "Refusing to record: the prompt in the migration is not the reviewed block. Nothing was called.",
    );
  }
  const fixture = dependencies.fixture();
  const usdCap = dependencies.usdCap ?? personaWriterEvalUsdCap;
  const resultPath = path.join(dependencies.scratchDirectory, `${commit}.json`);
  const apiKey = await dependencies.credential();
  const writer = await dependencies.createWriter(apiKey);

  let spentUsd = 0;
  let calls = 0;
  const results: RoleResult[] = [];
  const save = (status: "aborted" | "completed"): void => {
    dependencies.writeFile(
      resultPath,
      `${JSON.stringify(
        {
          callLimitPerRole: 2,
          calls,
          commit,
          effort: prompt.effort,
          model: prompt.model,
          recordedAt: dependencies.now().toISOString(),
          results,
          spentUsd: Number(spentUsd.toFixed(4)),
          status,
          usdCap,
        },
        null,
        2,
      )}\n`,
    );
  };
  const stopped = (message: string): PersonaWriterEvalOutcome => {
    save("aborted");
    return { calls, message, outcome: "aborted", resultPath, spentUsd };
  };

  for (const [index, role] of fixture.roles.entries()) {
    const inputs = personaRunInputsOf(role, index);
    const hints = role.hints ?? emptyAutonomousSourcingPersonaSearchHints;
    const result: RoleResult = {
      attempts: [],
      expectation: role.expectation,
      personas: [],
      retired: [],
      roleId: role.id,
      uncovered: [],
    };
    results.push(result);
    let repair: AutonomousSourcingRolePersonaWriterRepair | null = null;
    for (const attempt of [1, 2] as const) {
      if (spentUsd + personaWriterEvalCallWorstCaseUsd > usdCap) {
        return stopped(
          `Stopped before ${role.id}: another call could pass the ${String(usdCap)} USD cap (spent ${spentUsd.toFixed(2)} USD over ${String(calls)} calls).`,
        );
      }
      const built = buildAutonomousSourcingRolePersonaWriterInput(
        inputs,
        hints,
        repair,
        null,
        [],
      );
      dependencies.log(`Recording ${role.id}, attempt ${String(attempt)}...`);
      let outcome: AutonomousSourcingRolePersonaWriterAgentOutcome;
      calls += 1;
      try {
        outcome = await writer.writeRolePersonas({
          input: built.request,
          jsonSchema: prompt.jsonSchema,
          model: prompt.model,
          promptTemplate: prompt.template,
          reasoningEffort: prompt.effort,
        });
      } catch {
        return stopped(`The call for ${role.id} threw. Nothing was retried.`);
      }
      const cost = priceOpenAiRun(
        prompt.model,
        outcome.usage ?? null,
        systemAiRunClock,
      );
      const costUsd =
        cost.status === "calculated"
          ? cost.costMicroUsd / 1_000_000
          : personaWriterEvalCallWorstCaseUsd;
      spentUsd += costUsd;
      if (outcome.outcome === "failed") {
        result.attempts.push({
          accepted: false,
          costUsd,
          failure: outcome.errorCode,
          refusals: [],
        });
        return stopped(
          `The call for ${role.id} failed as ${outcome.errorCode}. Nothing was retried.`,
        );
      }
      const resolved = resolveAutonomousSourcingRolePersonaWriterAnswer(
        outcome.output,
        built.mapping,
        { attempt },
      );
      if (resolved.outcome === "refused") {
        result.attempts.push({
          accepted: false,
          costUsd,
          failure: null,
          refusals: resolved.refusals,
        });
        repair = {
          previousAnswer: outcome.output,
          refusals: resolved.refusals,
        };
        save("aborted");
        continue;
      }
      result.attempts.push({
        accepted: true,
        costUsd,
        failure: null,
        refusals: [],
      });
      const nameOf = (id: string): string =>
        role.companies[
          inputs.targetCompanies.findIndex(
            (company) => company.targetCompanyId === id,
          )
        ]?.name ?? "unknown";
      result.personas = resolved.writes.map((write) => ({
        companies: write.spec.currentEmployers.map(nameOf),
        label: write.label,
        rationale: write.rationale,
        titles: [...write.spec.titles],
      }));
      result.retired = resolved.retiredPersonaIds.map(
        (id) =>
          inputs.personas.find((persona) => persona.personaId === id)?.label ??
          "unknown",
      );
      result.uncovered = resolved.uncoveredTargetCompanyIds.map(nameOf);
      break;
    }
    save("aborted");
  }
  save("completed");
  return { calls, outcome: "completed", resultPath, spentUsd };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

function readFixture(): PersonaWriterEvalFixture {
  return parsePersonaWriterEvalFixture(
    JSON.parse(
      readFileSync(
        new URL(
          "./autonomous-sourcing-persona-writer-evaluation.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
  );
}

export async function main(argv: readonly string[]): Promise<number> {
  const args = parseEvalArguments(argv);
  if (args.mode === "usage") {
    console.error(args.message);
    return 2;
  }
  if (args.mode === "preview") {
    for (const line of previewLines(readFixture())) console.log(line);
    return 0;
  }
  const outcome = await recordPersonaWriterEval(args, {
    codeMatches: (commit) => {
      try {
        execFileSync(
          "git",
          [
            "diff",
            "--quiet",
            commit,
            "--",
            ".",
            ":(exclude)supabase/config.toml",
          ],
          { cwd: localSupabaseIdentity.workdir, stdio: "ignore" },
        );
        return true;
      } catch {
        return false;
      }
    },
    commit: () =>
      execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: repositoryRoot,
        encoding: "utf8",
      }).trim(),
    createWriter: async (apiKey) => {
      const { createOpenAIAutonomousSourcingRolePersonaWriter } =
        await import("@provena/integrations/autonomous-sourcing/openai-role-persona-writer");
      return createOpenAIAutonomousSourcingRolePersonaWriter(apiKey);
    },
    credential: readLocalAiCanaryCredential,
    fixture: readFixture,
    log: (line) => console.log(line),
    now: () => new Date(),
    prompt: () =>
      reviewedWriterPromptFrom(
        readFileSync(
          path.join(repositoryRoot, "supabase", "migrations", migrationFile),
          "utf8",
        ),
      ),
    scratchDirectory: path.join(
      repositoryRoot,
      personaWriterEvalScratchDirectoryName,
    ),
    writeFile: (filePath, text) => {
      mkdirSync(path.dirname(filePath), { recursive: true });
      writeFileSync(filePath, text, { mode: 0o600 });
    },
  });
  if (outcome.outcome === "aborted") {
    console.error(outcome.message);
    return 1;
  }
  console.log(
    `Recorded ${String(outcome.calls)} calls for ${outcome.spentUsd.toFixed(2)} USD. Results: ${outcome.resultPath}`,
  );
  return 0;
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error(
        "Persona writer evaluation failed without exposing provider data.",
      );
      process.exitCode = 1;
    });
}
