import { randomUUID } from "node:crypto";

import {
  type SourcingChatAgentPort,
  type SourcingChatAgentRequest,
  unavailableSourcingCompanyLookup,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
} from "@provena/application";
import { createDatabase } from "@provena/database";
import { companyBrainSections } from "@provena/domain";
import { RecordingEventPublisher } from "@provena/testkit";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import { createA2OutboxDispatcher } from "../src/inngest/a2-outbox-dispatcher.js";
import { createGenerateRoleBrain } from "../src/inngest/generate-role-brain.js";
import { createOutboxDispatcher } from "../src/inngest/outbox-dispatcher.js";
import { createRespondSourcingChat } from "../src/inngest/respond-sourcing-chat.js";

type Request = Readonly<{ kind: "brain" | "chat"; roleId: string }>;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function parseRequest(value: unknown): Request | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).sort().join(",") !== "kind,roleId" ||
    (record.kind !== "brain" && record.kind !== "chat") ||
    typeof record.roleId !== "string" ||
    !uuid.test(record.roleId)
  )
    return null;
  return { kind: record.kind, roleId: record.roleId };
}

async function run(request: Request) {
  const owner = new Client({
    application_name: "provena_e2e_sourcing_activation_worker",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
  try {
    await owner.connect();
    const jobType =
      request.kind === "brain"
        ? "generate-role-brain-v1"
        : "respond-sourcing-chat-v1";
    const jobs = await owner.query<{ id: string }>(
      `select id from app.job_runs
       where job_type = $1::text and input_json ->> 'roleId' = $2::text
         and status = 'pending'
       order by created_at desc, id desc limit 1`,
      [jobType, request.roleId],
    );
    const jobId = jobs.rows[0]?.id;
    if (!jobId) throw new Error("Expected one queued worker job for the Role");
    let networkAttempts = 0;
    const client = new Inngest({
      id: "synthetic-activation-journey",
      isDev: true,
      fetch: async () => {
        networkAttempts += 1;
        throw new Error("provider_network_forbidden");
      },
    });
    const publisher = new RecordingEventPublisher();
    const dispatcher =
      request.kind === "brain"
        ? createA2OutboxDispatcher(client, worker, {
            claimToken: randomUUID,
            now: () => new Date(),
            publisher,
          })
        : createOutboxDispatcher(client, worker, {
            claimToken: randomUUID,
            now: () => new Date(),
            publisher,
          });
    const eventName =
      request.kind === "brain"
        ? "provena/role-brain.generate.requested.v1"
        : "provena/sourcing-chat.turn.requested.v1";
    const exactPublications = () =>
      publisher.published.filter(
        (event) =>
          event.eventName === eventName &&
          typeof event.envelope === "object" &&
          event.envelope !== null &&
          Reflect.get(event.envelope, "recordId") === jobId,
      );
    // Earlier browser cases may leave other synthetic outbox rows. Sweep the
    // real dispatcher fairly through its bounded batches to our exact job.
    for (
      let sweep = 0;
      sweep < 100 && exactPublications().length === 0;
      sweep += 1
    ) {
      const before = publisher.published.length;
      const dispatched = await new InngestTestEngine({
        function: dispatcher,
      }).execute({
        events: [
          { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
        ],
      });
      if (dispatched.error !== undefined)
        throw new Error("Worker outbox dispatch failed");
      if (publisher.published.length === before) break;
    }
    const publications = exactPublications();
    if (publications.length !== 1)
      throw new Error("Expected exactly one published worker request");
    const envelope = publications[0]!.envelope;
    if (request.kind === "brain") {
      let calls = 0;
      const generator = createGenerateRoleBrain(client, worker, {
        extract: async () => {
          calls += 1;
          return Object.freeze({
            usage: {
              cachedInputTokens: 0,
              inputTokens: 10,
              outputTokens: 5,
              reasoningTokens: 0,
              webSearchCalls: 0,
            },
            inputTokenCount: 10,
            outcome: "succeeded" as const,
            output: Object.freeze({
              anti_pattern: { coverage: "not_covered" as const, items: [] },
              location_rule: { coverage: "not_covered" as const, items: [] },
              must_have: {
                coverage: "covered" as const,
                items: [
                  {
                    displayText: "TypeScript",
                    evidenceLineNumbers: [1],
                  },
                ],
              },
              nice_to_have: { coverage: "not_covered" as const, items: [] },
              salary_band: { coverage: "not_covered" as const, items: [] },
              selling_point: { coverage: "not_covered" as const, items: [] },
              seniority: { coverage: "not_covered" as const, items: [] },
              target_background: {
                coverage: "not_covered" as const,
                items: [],
              },
              target_company: { coverage: "not_covered" as const, items: [] },
            }),
            outputTokenCount: 5,
          });
        },
      });
      const outcome = await new InngestTestEngine({
        function: generator,
      }).execute({
        events: [{ data: envelope, name: eventName }],
      });
      const persisted = await owner.query<{
        jobStatus: string;
        versionId: string | null;
      }>(
        `select job.status::text as "jobStatus", brain.current_version_id as "versionId"
         from app.job_runs as job
         join app.role_brains as brain on brain.id = job.subject_id
         where job.id = $1::uuid and brain.role_id = $2::uuid`,
        [jobId, request.roleId],
      );
      if (
        outcome.error !== undefined ||
        calls !== 1 ||
        networkAttempts !== 0 ||
        persisted.rows[0]?.jobStatus !== "succeeded" ||
        !persisted.rows[0].versionId
      )
        throw new Error("Brain worker did not persist a version");
      return { kind: "settled", jobId, portCalls: calls };
    }
    let calls = 0;
    const agent: SourcingChatAgentPort = Object.freeze({
      respond: async (request: SourcingChatAgentRequest) => {
        const companySources = request.sources.filter(
          (source) => source.kind === "company_brain",
        );
        const roleSources = request.sources.filter(
          (source) => source.kind === "role_brain",
        );
        if (
          companySources.length !== companyBrainSections.length ||
          !companyBrainSections.every((section) =>
            companySources.some(
              (source) =>
                source.section === section &&
                source.ordinal === 0 &&
                source.text === `Persisted nine ${section}`,
            ),
          ) ||
          roleSources.length !== 1 ||
          roleSources[0]?.section !== "must_have" ||
          roleSources[0]?.text !== "TypeScript"
        )
          throw new Error("Sourcing worker received unexpected Brain context");
        calls += 1;
        return Object.freeze({
          usage: {
            cachedInputTokens: 0,
            inputTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
            webSearchCalls: 0,
          },
          envelope: {
            assumptions: [],
            components: [],
            kind: "proposal" as const,
            proposal: {
              additions: [],
              promptText: "Engineers.",
              spec: {
                definitions: [],
                kind: "checklist" as const,
                notes: { answers: [], assumptions: [] },
                queryPlan: {
                  schemaVersion: 1 as const,
                  variants: [{ numResults: 10, query: "engineers" }],
                },
                ranking: [],
                requirements: [],
                schemaVersion: 2 as const,
              },
            },
            questions: null,
            reply: "I proposed a synthetic engineering search.",
            schemaVersion: 6 as const,
          },
          inputTokenCount: 0,
          outcome: "answered" as const,
          outputTokenCount: 0,
        });
      },
    });
    const responder = createRespondSourcingChat(client, worker, agent, {
      companyFacts: null,
      companyLookup: unavailableSourcingCompanyLookup,
      explore: unavailableSourcingExploreValues,
      findCompanies: unavailableSourcingFindCompanies,
      preview: unavailableSourcingPeoplePreview,
      resolve: unavailableSourcingResolve,
    });
    const outcome = await new InngestTestEngine({
      function: responder,
    }).execute({
      events: [{ data: envelope, name: eventName }],
    });
    const persisted = await owner.query<{
      jobStatus: string;
      turnStatus: string;
      versionId: string | null;
      currentVersionId: string | null;
    }>(
      `select job.status::text as "jobStatus", turn.status::text as "turnStatus",
         turn.result_version_id as "versionId", strategy.current_version_id as "currentVersionId"
       from app.job_runs as job
       join app.sourcing_chat_turns as turn on turn.id = job.subject_id
       left join app.strategies as strategy on strategy.id = turn.strategy_id
       where job.id = $1::uuid and turn.role_id = $2::uuid`,
      [jobId, request.roleId],
    );
    if (
      outcome.error !== undefined ||
      calls !== 1 ||
      networkAttempts !== 0 ||
      persisted.rows[0]?.jobStatus !== "succeeded" ||
      persisted.rows[0].turnStatus !== "succeeded" ||
      !persisted.rows[0].versionId ||
      persisted.rows[0].versionId !== persisted.rows[0].currentVersionId
    )
      throw new Error("Chat worker did not persist the strategy version");
    return { kind: "settled", jobId, portCalls: calls };
  } finally {
    await worker.close().catch(() => undefined);
    await owner.end().catch(() => undefined);
  }
}

function send(message: unknown, code: number): void {
  if (!process.send) process.exit(1);
  process.send(message, (error) => process.exit(error === null ? code : 1));
}

process.once("message", (message: unknown) => {
  const request = parseRequest(message);
  if (!request)
    return send(
      { kind: "error", message: "Invalid browser worker request" },
      1,
    );
  void run(request).then(
    (result) => send(result, 0),
    (error: unknown) =>
      send(
        {
          kind: "error",
          message:
            error instanceof Error
              ? error.message.slice(0, 500)
              : "Worker failed",
        },
        1,
      ),
  );
});
