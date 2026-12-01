import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { reviewedLocalPrompts } from "./ai-prompts.js";

/**
 * The fit judge and willingness prompts as the migrations that seed them embed them, read without a
 * database, and the reviewed pin that says which bytes are the reviewed ones. The fixture replays
 * and the recorders stand on this one reader, so "the prompt the evals ran" and "the prompt the
 * migration ships" cannot drift apart without a test failing. Both rows are seeded inactive: the
 * evals read the text and never activate anything.
 */

type PromptSeed = Readonly<{
  capability: string;
  /** The `do` block's dollar tag in the seeding migration. */
  migration: string;
  tag: string;
}>;

const seeds = Object.freeze({
  fit: {
    capability: "autonomous_sourcing_fit_judge",
    migration: "20261130022912_autonomous_sourcing_fit_judge.sql",
    tag: "$autonomous_sourcing_fit_judge_prompt_v1$",
  },
  move: {
    capability: "autonomous_sourcing_move_read",
    migration: "20261130055611_autonomous_sourcing_move_read.sql",
    tag: "$autonomous_sourcing_move_read_prompt_v1$",
  },
} satisfies Record<string, PromptSeed>);

export type JudgeEvalPromptKind = keyof typeof seeds;

export type ReviewedJudgeEvalPrompt = Readonly<{
  id: string;
  /** The output schema as the migration embeds it, parsed. */
  jsonSchema: unknown;
  model: string;
  provider: "openai";
  reasoningEffort: string;
  template: string;
  templateHash: string;
  version: number;
}>;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function readMigration(file: string): string {
  return readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  );
}

/**
 * The reviewed prompt of one capability: the migration's template, accepted only when its hash is
 * the pin's. A template that changed without a re-review throws, naming both hashes, so no eval
 * ever runs against a prompt nobody reviewed.
 */
export function reviewedJudgeEvalPrompt(
  kind: JudgeEvalPromptKind,
  readSeed: (file: string) => string = readMigration,
): ReviewedJudgeEvalPrompt {
  const seed = seeds[kind];
  const pin = reviewedLocalPrompts.filter(
    (prompt) => prompt.capability === seed.capability,
  );
  if (pin.length !== 1) {
    throw new Error(
      `The local pin list must carry exactly one ${seed.capability} prompt.`,
    );
  }
  const reviewed = pin[0]!;
  const migration = readSeed(seed.migration);
  const block = migration.split(`do ${seed.tag}`)[1]?.split(`${seed.tag};`)[0];
  const template = block?.match(/\$prompt\$([\s\S]*?)\$prompt\$/u)?.[1];
  const schema = block?.match(/\$schema\$([\s\S]*?)\$schema\$/u)?.[1];
  const reasoningEffort = block?.match(/new_schema_hash, '(\w+)'\s*\)/u)?.[1];
  if (
    block === undefined ||
    template === undefined ||
    schema === undefined ||
    reasoningEffort === undefined
  ) {
    throw new Error(
      `The ${seed.capability} migration no longer embeds a $prompt$ template, a $schema$ schema and a reasoning effort.`,
    );
  }
  const templateHash = sha256Hex(template);
  if (templateHash !== reviewed.templateHash) {
    throw new Error(
      `The ${seed.capability} template in the migration (${templateHash}) is not the reviewed pin (${reviewed.templateHash}). Re-review the prompt, move the pin, and re-record the evals.`,
    );
  }
  return Object.freeze({
    id: reviewed.id,
    jsonSchema: JSON.parse(schema) as unknown,
    model: reviewed.model,
    provider: reviewed.provider,
    reasoningEffort,
    template,
    templateHash,
    version: reviewed.version,
  });
}

export function fitJudgeEvalPrompt(): ReviewedJudgeEvalPrompt {
  return reviewedJudgeEvalPrompt("fit");
}

export function moveReadEvalPrompt(): ReviewedJudgeEvalPrompt {
  return reviewedJudgeEvalPrompt("move");
}
