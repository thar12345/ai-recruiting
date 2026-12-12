import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { readLocalAiCanaryCredential } from "./ai-account-canary-system.js";
import { reviewedLocalPrompts } from "./ai-prompts.js";
import {
  formatMarketNewsCheckPreview,
  formatMarketNewsCheckReport,
  MarketNewsCheckInputError,
  parseMarketNewsCheckArguments,
  parseMarketNewsCheckSubjects,
  reviewedMarketNewsCheckPrompt,
  runMarketNewsCheck,
  type MarketNewsCheckPromptPin,
  type MarketNewsCheckPromptRow,
  type MarketNewsCheckSender,
} from "./market-news-check-core.js";

/**
 * PRO-756. `pnpm local:ai:market-news:check -- <subjects.json> [--execute] [--max-usd N]`: the owner's
 * one recorded real run of the market news research prompt on a fixed set of public news, before a
 * release that activates it. The subjects file lives outside the repository. Without `--execute` the
 * command only says what it would do. With it the command reads the active prompt from the local
 * database, refuses unless that is the reviewed version 2, calls the provider once for each company
 * while the spend limit gates each call (it does not cap one), and prints the kept and dropped events, the known events found and the cost.
 * It writes nothing to any database.
 */

const usage =
  "Usage: pnpm local:ai:market-news:check -- <subjects.json> [--execute] [--max-usd N]";
const maximumFileBytes = 64 * 1_024;

async function loadActivePromptRow(): Promise<MarketNewsCheckPromptRow | null> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) return null;
  let client: Client | null = null;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") return null;
    client = new Client({
      application_name: "provena_local_market_news_check",
      connectionString: resolveLocalDatabaseConnectionUrl(),
      connectionTimeoutMillis: 10_000,
      query_timeout: 30_000,
    });
    await client.connect();
    await client.query("begin isolation level repeatable read read only");
    await client.query("set local role provena_migrator");
    const result = await client.query<{
      id: string;
      jsonSchema: unknown;
      model: string;
      promptTemplate: string;
      reasoningEffort: string | null;
      schemaHash: string;
      templateHash: string;
      version: number;
    }>(
      `select id::text, output_schema_json as "jsonSchema", model_default as model,
         prompt_template as "promptTemplate", reasoning_effort as "reasoningEffort",
         pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
           output_schema_json::text, 'UTF8'), 'sha256'), 'hex') as "schemaHash",
         pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
           prompt_template, 'UTF8'), 'sha256'), 'hex') as "templateHash",
         version_number as version
       from app.ai_prompt_versions
       where capability = 'market_news_research'
         and activated_at is not null and retired_at is null`,
    );
    await client.query("rollback");
    return result.rows.length === 1 ? (result.rows[0] ?? null) : null;
  } catch {
    return null;
  } finally {
    await client?.end().catch(() => undefined);
    prepared.session.dispose();
  }
}

export interface MarketNewsCheckDependencies {
  /** The key of the provider, or null. Never printed. */
  readonly apiKey: () => Promise<string | null>;
  readonly createSender: (apiKey: string) => Promise<MarketNewsCheckSender>;
  readonly error: (line: string) => void;
  readonly loadPromptRow: () => Promise<MarketNewsCheckPromptRow | null>;
  readonly log: (line: string) => void;
  readonly now: () => Date;
  readonly pin: () => MarketNewsCheckPromptPin | null;
  readonly readSubjects: (file: string) => Promise<string>;
}

const systemDependencies: MarketNewsCheckDependencies = Object.freeze({
  apiKey: () => readLocalAiCanaryCredential().catch(() => null),
  createSender: async (apiKey: string) => {
    const { createOpenAIMarketNewsResearch } =
      await import("@provena/integrations/market-news/openai");
    const research = createOpenAIMarketNewsResearch(apiKey);
    const send: MarketNewsCheckSender = async (request) => {
      const outcome = await research.research(request);
      return outcome.outcome === "succeeded"
        ? {
            outcome: "succeeded" as const,
            output: outcome.output,
            returnedSourceUrls: outcome.returnedSourceUrls,
            usage: outcome.usage,
          }
        : { errorCode: outcome.errorCode, outcome: "failed" as const };
    };
    return send;
  },
  error: (line: string) => console.error(line),
  loadPromptRow: loadActivePromptRow,
  log: (line: string) => console.log(line),
  now: () => new Date(),
  pin: () =>
    reviewedLocalPrompts.find(
      (item) => item.capability === "market_news_research",
    ) ?? null,
  readSubjects: async (file: string) => {
    const stats = await stat(file);
    if (!stats.isFile() || stats.size > maximumFileBytes) {
      throw new MarketNewsCheckInputError("file_unreadable");
    }
    return readFile(file, "utf8");
  },
});

export async function runMarketNewsCheckCli(
  arguments_: readonly string[],
  dependencies: MarketNewsCheckDependencies = systemDependencies,
): Promise<number> {
  const parsed = parseMarketNewsCheckArguments(arguments_);
  if (parsed === null) {
    dependencies.error(usage);
    return 2;
  }
  let subjects;
  try {
    subjects = parseMarketNewsCheckSubjects(
      await dependencies.readSubjects(parsed.file),
    );
  } catch (error) {
    dependencies.error(
      `The subjects file was refused: ${
        error instanceof MarketNewsCheckInputError
          ? error.code
          : "file_unreadable"
      }.`,
    );
    return 2;
  }

  if (!parsed.execute) {
    for (const line of formatMarketNewsCheckPreview(
      subjects,
      parsed.maximumUsd,
    )) {
      dependencies.log(line);
    }
    return 0;
  }

  const apiKey = await dependencies.apiKey();
  if (apiKey === null) {
    dependencies.error(
      "The local AI configuration holds no usable OpenAI key, so nothing was called. Run pnpm local:ai:configure first.",
    );
    return 1;
  }
  const pin = dependencies.pin();
  const prompt =
    pin === null
      ? null
      : reviewedMarketNewsCheckPrompt(await dependencies.loadPromptRow(), pin);
  if (prompt === null) {
    dependencies.error(
      "The local database does not hold the reviewed market news research prompt version 2 as its active prompt, so nothing was called.",
    );
    return 1;
  }

  const report = await runMarketNewsCheck({
    maximumUsd: parsed.maximumUsd,
    now: dependencies.now,
    prompt,
    send: await dependencies.createSender(apiKey),
    subjects,
  });
  for (const line of formatMarketNewsCheckReport(report, subjects)) {
    dependencies.log(line);
  }
  return 0;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runMarketNewsCheckCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
