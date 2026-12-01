import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  autonomousSourcingRolePersonaWriterAnswerSchema,
  autonomousSourcingRolePersonaWriterJsonSchema,
} from "@provena/contracts";
import { isAutonomousSourcingBrief } from "@provena/domain";
import type {
  AutonomousSourcingRolePersonaWriterAgentOutcome,
  AutonomousSourcingRolePersonaWriterAgentRequest,
} from "@provena/application";

import {
  parseEvalArguments,
  parsePersonaWriterEvalFixture,
  personaRunInputsOf,
  personaWriterEvalScratchDirectoryName,
  previewLines,
  recordPersonaWriterEval,
  reviewedWriterPromptFrom,
  type PersonaWriterEvalDependencies,
} from "./autonomous-sourcing-persona-writer-eval.js";

const fixture = parsePersonaWriterEvalFixture(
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
const commit = "c".repeat(40);
const scratch = path.resolve("/tmp/provena-persona-writer-eval-test");

const migration = readFileSync(
  new URL(
    "../../supabase/migrations/20261129133957_autonomous_sourcing_persona_writer.sql",
    import.meta.url,
  ),
  "utf8",
);

describe("the persona writer evaluation fixture", () => {
  it("holds five synthetic roles of 15 to 40 offered companies, each with its expectation", () => {
    assert.equal(fixture.roles.length, 5);
    for (const role of fixture.roles) {
      assert.ok(role.companies.length >= 15 && role.companies.length <= 40);
      assert.ok(role.expectation.length > 80, role.id);
      assert.ok(role.limits.companyPool >= role.companies.length);
    }
    assert.equal(
      fixture.roles.filter((role) => role.personas.some((p) => p.held))
        .length >= 1,
      true,
      "one role has a held persona",
    );
    assert.ok(
      fixture.roles.some((role) => role.hints !== null),
      "one role has hints",
    );
    assert.ok(
      fixture.roles.some((role) => role.hints === null),
      "one role has none",
    );
  });

  it("holds briefs the application accepts, and text no screen would withhold", () => {
    for (const [index, role] of fixture.roles.entries()) {
      const inputs = personaRunInputsOf(role, index);
      assert.ok(isAutonomousSourcingBrief(inputs.brief), role.id);
      assert.equal(inputs.brief.role.id, inputs.roleId);
    }
    const preview = previewLines(fixture).join("\n");
    assert.match(preview, /withheld by the screen: 0 texts, 0 hints/u);
    assert.doesNotMatch(preview, /withheld by the screen: [1-9]/u);
  });

  it("is synthetic: no email address, link, phone number or real-looking name", () => {
    const text = JSON.stringify(fixture);
    assert.doesNotMatch(
      text,
      /@|https?:\/\/|\+\d{2}|\d{3}[ -]\d{3,4}[ -]\d{3,4}/u,
    );
  });

  it("refuses a damaged fixture", () => {
    assert.throws(() => parsePersonaWriterEvalFixture({ roles: [] }));
    const bad = JSON.parse(JSON.stringify(fixture));
    bad.roles[1].personas[0].spec.currentEmployers = ["Not Offered Inc"];
    assert.throws(() => parsePersonaWriterEvalFixture(bad));
    const twice = JSON.parse(JSON.stringify(fixture));
    twice.roles[0].companies[1].name = twice.roles[0].companies[0].name;
    assert.throws(() => parsePersonaWriterEvalFixture(twice));
  });
});

describe("the arguments", () => {
  it("previews by default and records only with the exact confirmation", () => {
    assert.deepEqual(parseEvalArguments([]), { mode: "preview" });
    assert.deepEqual(parseEvalArguments(["--"]), { mode: "preview" });
    assert.deepEqual(parseEvalArguments(["--", "preview"]), {
      mode: "preview",
    });
    assert.deepEqual(
      parseEvalArguments(["record", "--confirm-reviewed-pro-784", commit]),
      { commit, mode: "record" },
    );
    for (const bad of [
      ["record"],
      ["record", "--confirm-reviewed-pro-784"],
      ["record", "--confirm-reviewed-pro-784", "abc"],
      ["record", "--confirm-reviewed-pro-784", commit, "--extra"],
      ["--confirm-reviewed-pro-784", commit],
      ["record", "--confirm-reviewed-pro-785", commit],
      ["something"],
    ]) {
      assert.equal(parseEvalArguments(bad).mode, "usage", bad.join(" "));
    }
  });
});

describe("the preview", () => {
  it("builds every role's input through the application and says what is expected, with no network", () => {
    const lines = previewLines(fixture);
    assert.match(
      lines[0]!,
      /preview\. Nothing is called and nothing is written/u,
    );
    assert.match(
      lines.join("\n"),
      /hard cap 4 USD, at most two calls for each role/u,
    );
    for (const role of fixture.roles) {
      assert.ok(lines.some((line) => line.startsWith(`${role.id}: `)));
      assert.ok(lines.includes(`  expected: ${role.expectation}`));
    }
    assert.ok(lines.some((line) => /hints present/u.test(line)));
    assert.ok(lines.some((line) => /\(1 held\)/u.test(line)));
  });
});

// ---------------------------------------------------------------------------
// A recording with a fake writer: no provider, no key
// ---------------------------------------------------------------------------

type Calls = {
  credential: number;
  logs: string[];
  requests: AutonomousSourcingRolePersonaWriterAgentRequest[];
  writes: { path: string; text: string }[];
};

const usage = (inputTokens: number, outputTokens: number) => ({
  cachedInputTokens: 0,
  inputTokens,
  outputTokens,
  reasoningTokens: 0,
  webSearchCalls: 0,
});

/** An answer for the first role: keeps nothing, groups every offered company in one persona each of eight. */
function answerFor(
  request: AutonomousSourcingRolePersonaWriterAgentRequest,
): unknown {
  const refs = request.input.targetCompanies.map((company) => company.ref);
  const held = request.input.personas.filter((persona) => persona.held);
  const keep = request.input.personas
    .filter((persona) => !persona.held)
    .map((persona) => persona.ref);
  const size = request.input.limits.sourceCompaniesMax;
  const count = Math.min(
    request.input.limits.personasMax - held.length - keep.length,
    Math.ceil(refs.length / size),
    3,
  );
  // A title inside the role's band: the highest level it names.
  const title =
    {
      director: "Director of Engineering",
      lead: "Lead Engineer",
      manager: "Engineering Manager",
      mid: "Software Engineer",
      senior: "Senior Engineer",
    }[request.input.brief.seniority.band.levelMax as string] ??
    "Senior Engineer";
  return {
    keep,
    personas: Array.from({ length: count }, (_unused, index) => ({
      label: `Synthetic group ${String(index + 1)}`,
      rationale: "A group of companies with the same kind of titles.",
      replaces: null,
      spec: {
        currentEmployers: refs.slice(index * size, index * size + size),
        educationLevel: "none",
        employment: "current",
        experienceYears: { max: null, min: 6 },
        locations: ["London"],
        minTenureMonths: 12,
        pastEmployers: [],
        titles: [`${title} ${String.fromCharCode(65 + index)}`],
      },
    })),
  };
}

function harness(
  respond: (
    request: AutonomousSourcingRolePersonaWriterAgentRequest,
    call: number,
  ) => AutonomousSourcingRolePersonaWriterAgentOutcome | Promise<never>,
  overrides: Partial<PersonaWriterEvalDependencies> = {},
) {
  const calls: Calls = { credential: 0, logs: [], requests: [], writes: [] };
  const dependencies: PersonaWriterEvalDependencies = {
    codeMatches: () => true,
    commit: () => commit,
    createWriter: async () => ({
      writeRolePersonas: async (request) => {
        calls.requests.push(request);
        return respond(request, calls.requests.length);
      },
    }),
    credential: async () => {
      calls.credential += 1;
      return "synthetic-not-a-key";
    },
    fixture: () => fixture,
    log: (line) => calls.logs.push(line),
    now: () => new Date("2026-11-29T12:00:00.000Z"),
    prompt: () => reviewedWriterPromptFrom(migration),
    scratchDirectory: scratch,
    writeFile: (filePath, text) => calls.writes.push({ path: filePath, text }),
    ...overrides,
  };
  return { calls, dependencies };
}

const succeeded = (
  output: unknown,
  tokens = { input: 8_000, output: 3_000 },
): AutonomousSourcingRolePersonaWriterAgentOutcome => ({
  inputTokenCount: tokens.input,
  outcome: "succeeded",
  output,
  outputTokenCount: tokens.output,
  usage: usage(tokens.input, tokens.output),
});

describe("recording", () => {
  it("reads the reviewed prompt from the migration", () => {
    const prompt = reviewedWriterPromptFrom(migration);
    assert.equal(prompt.model, "gpt-6-sol");
    assert.equal(prompt.effort, "medium");
    assert.deepEqual(
      prompt.jsonSchema,
      JSON.parse(JSON.stringify(autonomousSourcingRolePersonaWriterJsonSchema)),
    );
    assert.match(prompt.template, /untrusted quoted data/u);
    assert.throws(() => reviewedWriterPromptFrom("select 1;"));
    assert.throws(() =>
      reviewedWriterPromptFrom(
        migration.replace("'gpt-6-sol', new_prompt", "'other', new_prompt"),
      ),
    );
  });

  it("refuses another commit, a dirty tree and an unreviewed prompt before any key is read or call made", async () => {
    for (const [overrides, pattern] of [
      [{ commit: () => "d".repeat(40) }, /does not match the current commit/u],
      [{ codeMatches: () => false }, /tracked files differ/u],
      [
        {
          prompt: () => {
            throw new Error("changed");
          },
        },
        /not the reviewed block/u,
      ],
    ] as const) {
      const { calls, dependencies } = harness(() => succeeded({}), overrides);
      const outcome = await recordPersonaWriterEval(
        { commit, mode: "record" },
        dependencies,
      );
      assert.equal(outcome.outcome, "aborted");
      assert.match((outcome as { message: string }).message, pattern);
      assert.equal(calls.credential, 0);
      assert.equal(calls.requests.length, 0);
      assert.equal(calls.writes.length, 0);
    }
  });

  it("calls once for each role whose answer is accepted, and saves each role as it finishes", async () => {
    const { calls, dependencies } = harness((request) =>
      succeeded(answerFor(request)),
    );

    const outcome = await recordPersonaWriterEval(
      { commit, mode: "record" },
      dependencies,
    );

    assert.equal(outcome.outcome, "completed");
    assert.equal(calls.requests.length, 5);
    assert.equal(calls.credential, 1);
    for (const request of calls.requests) {
      assert.equal(request.input.repair, null);
      assert.equal(request.model, "gpt-6-sol");
      assert.equal(request.reasoningEffort, "medium");
      assert.ok(
        autonomousSourcingRolePersonaWriterAnswerSchema.safeParse(
          answerFor(request),
        ).success,
      );
    }
    const last = calls.writes.at(-1)!;
    assert.equal(last.path, path.join(scratch, `${commit}.json`));
    const saved = JSON.parse(last.text);
    assert.equal(saved.status, "completed");
    assert.equal(saved.results.length, 5);
    assert.equal(saved.callLimitPerRole, 2);
    assert.ok(
      calls.writes.length >= fixture.roles.length + 1,
      "each role is saved as it finishes",
    );
    // The hand check reads names, never ids.
    assert.doesNotMatch(last.text, /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-/u);
    assert.ok(saved.results[0].personas.length > 0);
    assert.ok(saved.results[0].personas[0].companies[0]);
    assert.ok(saved.spentUsd > 0 && saved.spentUsd <= 4);
  });

  it("asks a role a second time with the refusals, and never a third", async () => {
    const { calls, dependencies } = harness((request) =>
      succeeded(
        request.input.repair === null
          ? { keep: [], personas: [], skills: ["payments"] }
          : { keep: [], personas: [], skills: ["payments"] },
      ),
    );

    const outcome = await recordPersonaWriterEval(
      { commit, mode: "record" },
      dependencies,
    );

    assert.equal(outcome.outcome, "completed");
    assert.equal(calls.requests.length, 10);
    assert.equal(calls.requests[0]!.input.repair, null);
    assert.deepEqual(calls.requests[1]!.input.repair?.refusals, [
      { path: "skills", reason: "output_invalid" },
    ]);
    assert.deepEqual(
      calls.requests[1]!.input.targetCompanies,
      calls.requests[0]!.input.targetCompanies,
    );
    const saved = JSON.parse(calls.writes.at(-1)!.text);
    assert.equal(saved.results[0].attempts.length, 2);
    assert.equal(saved.results[0].personas.length, 0);
  });

  it("stops before a call whose worst case would pass the cap, and keeps what it recorded", async () => {
    const { calls, dependencies } = harness(
      (request) =>
        succeeded(answerFor(request), { input: 400_000, output: 40_000 }),
      { usdCap: 1.5 },
    );

    const outcome = await recordPersonaWriterEval(
      { commit, mode: "record" },
      dependencies,
    );

    assert.equal(outcome.outcome, "aborted");
    assert.match(
      (outcome as { message: string }).message,
      /could pass the 1.5 USD cap/u,
    );
    assert.ok(calls.requests.length < 5);
    const saved = JSON.parse(calls.writes.at(-1)!.text);
    assert.equal(saved.status, "aborted");
    assert.ok(saved.results.length >= 1);
  });

  it("stops on a failed call and on a throw without retrying", async () => {
    const failed = harness(() => ({
      errorCode: "provider_timeout",
      outcome: "failed",
      retryable: true,
    }));
    const failedOutcome = await recordPersonaWriterEval(
      { commit, mode: "record" },
      failed.dependencies,
    );
    assert.equal(failedOutcome.outcome, "aborted");
    assert.match(
      (failedOutcome as { message: string }).message,
      /provider_timeout/u,
    );
    assert.equal(failed.calls.requests.length, 1);

    const thrown = harness(() => Promise.reject(new Error("socket")));
    const thrownOutcome = await recordPersonaWriterEval(
      { commit, mode: "record" },
      thrown.dependencies,
    );
    assert.equal(thrownOutcome.outcome, "aborted");
    assert.equal(thrown.calls.requests.length, 1);
  });

  it("writes to the gitignored scratch directory named by the repository", () => {
    assert.equal(
      personaWriterEvalScratchDirectoryName,
      ".provena-local-persona-writer-eval",
    );
    const ignore = readFileSync(
      new URL("../../.gitignore", import.meta.url),
      "utf8",
    );
    assert.ok(
      ignore.split("\n").includes("/.provena-local-persona-writer-eval/"),
    );
    const manifest = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ) as { scripts: Record<string, string> };
    assert.match(
      manifest.scripts["local:ai:persona-writer:eval"] ?? "",
      /autonomous-sourcing-persona-writer-eval\.ts$/u,
    );
  });
});
