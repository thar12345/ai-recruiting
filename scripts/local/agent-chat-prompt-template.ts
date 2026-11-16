import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { reviewedLocalPrompts } from "./ai-prompts.js";

/**
 * The `agent_chat_turn` prompt as the migration that seeds it embeds it, read
 * without a database, and the reviewed pin that says which bytes are the
 * reviewed ones. The eval replay and the recorder both stand on this one
 * reader, so "the prompt the evals ran" and "the prompt the migration ships"
 * cannot drift apart without a test failing.
 */
const migrationUrl = new URL(
  "../../supabase/migrations/20261116181739_agent_chat_turn_prompt_v10.sql",
  import.meta.url,
);

export type AgentChatPromptSource = Readonly<{
  migration: string;
  /** The migration from the prompt's `do` block on, where its insert lives. */
  promptBlock: string;
  /** The output schema as the migration embeds it. */
  schemaSource: string;
  template: string;
}>;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Reads the template and schema out of the seeding migration. */
export function readAgentChatPromptSource(): AgentChatPromptSource {
  const migration = readFileSync(migrationUrl, "utf8");
  const template = /\$prompt\$(.*?)\$prompt\$;/su.exec(migration)?.[1];
  const schemaSource =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/su.exec(
      migration,
    )?.[1];
  if (template === undefined || schemaSource === undefined) {
    throw new Error(
      "The agent chat migration no longer embeds a $prompt$ template and a $schema$ schema.",
    );
  }
  return Object.freeze({
    migration,
    promptBlock: migration.slice(migration.indexOf("do $agent_chat_turn_v10$")),
    schemaSource,
    template,
  });
}

export type ReviewedAgentChatPrompt = Readonly<{
  id: string;
  model: string;
  provider: "openai";
  reasoningEffort: string;
  template: string;
  templateHash: string;
  version: number;
}>;

/**
 * The reviewed prompt: the migration's template, accepted only when its hash is
 * the pin's. A template that changed without a re-review throws, naming the
 * two hashes, so no eval ever runs against a prompt nobody reviewed.
 */
export function reviewedAgentChatPrompt(): ReviewedAgentChatPrompt {
  const pin = reviewedLocalPrompts.find(
    (prompt) => prompt.capability === "agent_chat_turn",
  );
  if (pin === undefined)
    throw new Error("The local pin list carries no agent_chat_turn prompt.");
  const source = readAgentChatPromptSource();
  const templateHash = sha256Hex(source.template);
  if (templateHash !== pin.templateHash) {
    throw new Error(
      `The agent_chat_turn template in the migration (${templateHash}) is not the reviewed pin (${pin.templateHash}). Re-review the prompt, move the pin, and re-record the evals.`,
    );
  }
  const reasoningEffort = /new_schema_hash, '(\w+)'/u.exec(
    source.promptBlock,
  )?.[1];
  if (reasoningEffort === undefined)
    throw new Error("The agent chat migration seeds no reasoning effort.");
  return Object.freeze({
    id: pin.id,
    model: pin.model,
    provider: pin.provider,
    reasoningEffort,
    template: source.template,
    templateHash,
    version: pin.version,
  });
}
