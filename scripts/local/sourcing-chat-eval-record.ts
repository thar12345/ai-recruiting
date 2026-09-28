import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import type { SourcingChatAgentPort } from "@provena/application";
import { sourcingSearchSpecSchema } from "@provena/contracts";
import { createOpenAISourcingChatAgent } from "@provena/integrations/sourcing-chat/openai";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { readLocalAiCanaryCredential } from "./ai-account-canary-system.js";
import { createLocalSourcingChatToolExecutor } from "./sourcing-local-tools.js";

/**
 * F9 (PRO-259). A one-shot recording run has no live job or claim to fence
 * against, so this executor port always admits and records progress as an
 * inert no-op rather than reaching a database.
 */
const alwaysAdmittingExecutorPort = Object.freeze({
  admitSourcingChatLookup: async () =>
    Object.freeze({ outcome: "admitted" as const }),
  recordSourcingChatTurnProgress: async () =>
    Object.freeze({ outcome: "recorded" as const }),
});

/**
 * PRO-254. A guarded, preview-by-default recorder for the sourcing chat
 * evaluation fixture: it runs the acceptance prompts ("senior engineers in
 * NY", "make it Boston") and the rest of `sourcing-chat-evaluation.json`'s
 * request inputs once each through the real OpenAI adapter, with the local
 * account's active prompt, and writes each case's actual model output,
 * duration and token usage back into the fixture.
 *
 * Preview mode (the default, `pnpm local:ai:sourcing-chat:record`) makes no
 * network call: it only prints the cases and their inputs. Live mode
 * requires the exact current commit as an explicit
 * `--confirm-record-sourcing-chat <commit>` token, so a stale invocation from
 * an older checkout is refused rather than silently recording against
 * different code, and reads the OpenAI key only from
 * `readLocalAiCanaryCredential` -- never an ambient environment variable.
 * This script is never invoked by CI.
 */

const fixturePath = new URL(
  "../../packages/integrations/test/fixtures/sourcing-chat-evaluation.json",
  import.meta.url,
);

type SourceLine = Readonly<{
  ordinal: number;
  section: string;
  text: string;
}>;

type RecentTurn = Readonly<{ agentReply: string; memberMessage: string }>;

type FixtureCase = Readonly<{
  companyBrainItems: readonly SourceLine[];
  companyName: string;
  currentSpec: unknown;
  id: string;
  newMessage: string;
  recentTurns: readonly RecentTurn[];
  /** F8-F12 (PRO-258/PRO-259/PRO-260/PRO-261/PRO-262): the fake sender's own
   * recorded resolve/preview_people/explore_values/find_companies/web_search
   * rounds in `sourcing-chat-evaluation.test.ts`. This script's live
   * recording drives the real tool ports directly rather than replaying
   * these -- it never reads this field -- but the `{ ...testCase, … }`
   * spread below must keep whatever a case already has on write, since a
   * live recording run does not itself observe or re-derive the queries and
   * results a real tool round would carry. A live run's own hosted
   * `web_search` rounds (unlike `find_companies`, not disabled here -- it
   * rides on `resolve` with no separate composition) are likewise never
   * captured into this field. */
  recordedToolRounds?: readonly unknown[];
  recordedOutput: Readonly<{
    assumptions: readonly string[];
    reply: string;
    spec: unknown;
  }>;
  roleBrainItems: readonly SourceLine[];
  roleTitle: string;
}>;

type Fixture = Readonly<{
  cases: readonly FixtureCase[];
  recording: Readonly<{
    cases?: readonly Readonly<{
      durationMs: number;
      id: string;
      usage: Readonly<{ inputTokens: number; outputTokens: number }>;
    }>[];
    model?: string;
    recordedAt?: string;
    status: "provisional_hand_authored" | "recorded";
  }>;
}>;

function loadFixture(): Fixture {
  return JSON.parse(readFileSync(fixturePath, "utf8")) as Fixture;
}

function currentCommit(): string {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
}

async function activeSourcingChatPrompt(): Promise<
  Readonly<{
    model: string;
    outputSchema: unknown;
    promptTemplate: string;
    reasoningEffort: "high" | "low" | "medium" | "minimal" | null;
  }>
> {
  const client = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  try {
    const result = await client.query<{
      model_default: string;
      output_schema_json: unknown;
      prompt_template: string;
      reasoning_effort: "high" | "low" | "medium" | "minimal" | null;
    }>(
      `select model_default, prompt_template, output_schema_json, reasoning_effort
       from app.ai_prompt_versions
       where capability = 'sourcing_chat_turn'
         and activated_at is not null
         and retired_at is null`,
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new Error(
        "No active sourcing_chat_turn prompt found on the local database.",
      );
    }
    return Object.freeze({
      model: row.model_default,
      outputSchema: row.output_schema_json,
      promptTemplate: row.prompt_template,
      reasoningEffort: row.reasoning_effort,
    });
  } finally {
    await client.end();
  }
}

function printPreview(fixture: Fixture): void {
  console.log(
    "PREVIEW -- no network call made. Cases that would be recorded:\n",
  );
  for (const testCase of fixture.cases) {
    console.log(`- ${testCase.id}: "${testCase.newMessage}"`);
  }
  console.log(
    "\nTo record for real, run with an owner's go-ahead:\n" +
      "  pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat <exact current commit sha>",
  );
}

async function recordLive(fixture: Fixture, expectedCommit: string) {
  const commit = currentCommit();
  if (commit !== expectedCommit) {
    throw new Error(
      `Refusing to record: the confirmed commit ${expectedCommit} does not match the current commit ${commit}.`,
    );
  }

  const apiKey = await readLocalAiCanaryCredential();
  const prompt = await activeSourcingChatPrompt();
  const agent: SourcingChatAgentPort = createOpenAISourcingChatAgent(apiKey);
  // F11 (PRO-261). F14 (PRO-264) composes `find_companies` for live
  // recording too, now that `sourcing-local-tools.ts` exists as one shared
  // implementation the canary also depends on.
  const { apiKey: crustApiKey } = (
    await import("@provena/config/crust-probe")
  ).loadCrustProbeConfig();
  const clock = { now: () => new Date() };
  const toolsConfigured = crustApiKey !== undefined;

  const recordedCases: FixtureCase[] = [];
  const latencies: {
    durationMs: number;
    id: string;
    usage: { inputTokens: number; outputTokens: number };
  }[] = [];

  for (const testCase of fixture.cases) {
    const startedAt = Date.now();
    const baseSpec = sourcingSearchSpecSchema.safeParse(testCase.currentSpec);
    // Each case gets its own executor: per-turn state (grounded companies,
    // preview caps, credits) must never leak between recorded cases.
    const executor = toolsConfigured
      ? await createLocalSourcingChatToolExecutor({
          apiKey: crustApiKey,
          baseSpec: baseSpec.success ? baseSpec.data : null,
          claim: {
            claimToken: "local-recording",
            jobId: `local-${testCase.id}`,
          },
          clock,
          port: alwaysAdmittingExecutorPort,
        })
      : null;
    const outcome = await agent.respond({
      answers: null,
      baseSpec: testCase.currentSpec,
      companyName: testCase.companyName,
      memberMessage: testCase.newMessage,
      model: prompt.model,
      outputSchema: prompt.outputSchema,
      promptTemplate: prompt.promptTemplate,
      reasoningEffort: prompt.reasoningEffort,
      recentTurns: testCase.recentTurns.map((turn) => ({
        ...turn,
        answers: null,
        questions: null,
      })),
      roleTitle: testCase.roleTitle,
      schemaVersion: 2,
      sources: [
        ...testCase.roleBrainItems.map((item) => ({
          kind: "role_brain" as const,
          ...item,
        })),
        ...testCase.companyBrainItems.map((item) => ({
          kind: "company_brain" as const,
          ...item,
        })),
      ],
      tools: executor?.toolSet ?? null,
    });
    const durationMs = Date.now() - startedAt;

    if (outcome.outcome !== "drafted") {
      throw new Error(
        `Case "${testCase.id}" failed as ${outcome.errorCode}; aborting the recording run without writing a partial fixture.`,
      );
    }

    recordedCases.push(
      Object.freeze({
        ...testCase,
        recordedOutput: Object.freeze({
          assumptions: outcome.assumptions,
          reply: outcome.reply,
          spec: outcome.spec,
        }),
      }),
    );
    latencies.push({
      durationMs,
      id: testCase.id,
      usage: {
        inputTokens: outcome.inputTokenCount,
        outputTokens: outcome.outputTokenCount,
      },
    });
  }

  const recorded: Fixture = Object.freeze({
    cases: Object.freeze(recordedCases),
    recording: Object.freeze({
      cases: Object.freeze(latencies),
      model: prompt.model,
      recordedAt: new Date().toISOString(),
      status: "recorded",
    }),
  });

  writeFileSync(fixturePath, `${JSON.stringify(recorded, null, 2)}\n`);

  console.log("Recorded. Latency table (target 5-10s per case):\n");
  console.table(
    latencies.map((entry) => ({
      case: entry.id,
      inputTokens: entry.usage.inputTokens,
      ms: entry.durationMs,
      outputTokens: entry.usage.outputTokens,
    })),
  );
}

export async function main(argv: readonly string[]): Promise<number> {
  const arguments_ = argv[0] === "--" ? argv.slice(1) : argv;
  const fixture = loadFixture();

  if (arguments_.length === 0 || arguments_[0] === "preview") {
    printPreview(fixture);
    return 0;
  }

  if (
    arguments_.length !== 2 ||
    arguments_[0] !== "--confirm-record-sourcing-chat"
  ) {
    console.error(
      "Usage: pnpm local:ai:sourcing-chat:record [-- preview | --confirm-record-sourcing-chat <exact current commit sha>]",
    );
    return 2;
  }

  const expectedCommit = arguments_[1] ?? "";
  try {
    await recordLive(fixture, expectedCommit);
    return 0;
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Recording run failed.",
    );
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error(
        "Sourcing chat eval recording failed without exposing provider data.",
      );
      process.exitCode = 1;
    });
}
