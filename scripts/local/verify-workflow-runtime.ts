import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { pathToFileURL } from "node:url";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { requireEmptyLocalMembers } from "../members/local-members.js";
import { describeCaughtDiagnostic } from "./cleanup-diagnostics.ts";
import {
  childExitFailureReason,
  formatWorkflowRuntimeFailure,
  parseWorkflowRuntimeChildFailure,
  type WorkflowRuntimeCheck,
  type WorkflowRuntimeFailureDiagnostic,
} from "./workflow-runtime-diagnostics.ts";

/**
 * Proves the built workflows app against the local Inngest dev server: the
 * registry it serves is exactly the one the deploy workflows assert, the
 * canary completes, one registered outbox row goes `pending → succeeded`
 * through the real `dispatch-outbox-v1` function and on to
 * `provision-role-sending-v1`, which without a provider key records the
 * synthetic sending domain as `failed`/`provider_not_configured`, and
 * `reconcile-provider-v1` without keys records both canonical connections as
 * disconnected and not configured without an enrichment grant or paid attempt.
 * The outbox rows carry UUIDs only; the fixtures use generated
 * identifiers and a synthetic Company, Role, domain and mailbox on
 * `example.invalid`, and every row the lane writes is removed before it
 * exits. Provider-free A2 checks carry protected transcript/generation and
 * weekly-diff requests through the real dispatcher and workers, including
 * reload, approval and duplicate-delivery assertions. The M11 check persists
 * one Stop, loses its first readback, and reconciles it without repeating the
 * provider mutation.
 */

const failureMessage = "The local workflow runtime smoke test failed.";
const freshLocalStateGuidance =
  "The workflow runtime smoke test runs only against freshly provisioned local state with zero active Members. Run pnpm local:setup, then retry.";
const repositoryRoot = process.cwd();
const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const startupTimeoutMilliseconds = 30_000;
const dispatchTimeoutMilliseconds = 60_000;
/**
 * The enrichment check waits out two policy intervals it cannot fake: a call
 * permit expires on the database's own clock, and `enrichment_attempts` refuses
 * an update, so the spacing release cannot be backdated. Those waits are the
 * proof rather than an obstacle to it, and they do not fit the shared budget.
 */
const enrichmentIntegrationTimeoutMilliseconds = 240_000;
const enrichmentCleanupTimeoutMilliseconds = 75_000;
// Scoped recovery waits out the real 120-second ambiguous provider-effect lease,
// in addition to restoring and checking its isolated database.
const scopedSendingIntegrationTimeoutMilliseconds = 240_000;
const simulatedAssistantIntegrationTimeoutMilliseconds = 240_000;
const portReleaseTimeoutMilliseconds = 10_000;
const pollIntervalMilliseconds = 250;
const workflowsAppId = "provena-workflows";
const functionsPageLimit = 100;
const maximumFunctionPages = 5;
export const workflowRuntimeFunctionCount = 132;
const dispatcherFunctionId = "dispatch-outbox-v1";
const reconcilerFunctionId = "reconcile-provider-v1";
const sendingReconcilerFunctionId = "reconcile-sending-v1";
const dispatchFixtureEventType = "provena/role-sending.setup.requested.v1";
const companyBrainRetryIntegrationModule =
  "./apps/workflows/testkit/verify-company-brain-retry-dispatch-integration.ts";
const roleBrainGenerationIntegrationModule =
  "./apps/workflows/testkit/verify-role-brain-generation-integration.ts";
const roleBrainDiffIntegrationModule =
  "./apps/workflows/testkit/verify-role-brain-diff-integration.ts";
const roleTargetRankingIntegrationModule =
  "./apps/workflows/testkit/verify-role-target-ranking-integration.ts";
const contextBrainBuildIntegrationModule =
  "./apps/workflows/testkit/verify-context-brain-build-integration.ts";
const simulatedAssistantIntegrationModule =
  "./scripts/client-connect/verify-simulated-assistant-integration.ts";
const sourcingChatIntegrationModule =
  "./apps/workflows/testkit/verify-sourcing-chat-integration.ts";
const sourcingRunIntegrationModule =
  "./apps/workflows/testkit/verify-sourcing-run-integration.ts";
const autonomousSourcingPersonaCycleIntegrationModule =
  "./apps/workflows/testkit/verify-autonomous-sourcing-persona-cycle-integration.ts";
const autonomousSourcingAutoStartIntegrationModule =
  "./apps/workflows/testkit/verify-autonomous-sourcing-auto-start-integration.ts";
const enrichmentIntegrationModule =
  "./apps/workflows/testkit/verify-enrichment-integration.ts";
const enrollmentControlIntegrationModule =
  "./apps/workflows/testkit/verify-enrollment-control-integration.ts";
const sendingWebhookIntegrationModule =
  "./apps/workflows/testkit/verify-sending-webhook-integration.ts";
const outreachProductionJourneyModule =
  "./apps/workflows/testkit/verify-outreach-production-journey.ts";
const requiredOwnedPorts = [3_001, 8_288] as const;

/** Function id and trigger count, as the deploy workflows assert them. */
type ExpectedFunction = readonly [string, number];
export const workflowRuntimeExpectedFunctions: readonly ExpectedFunction[] =
  Object.freeze([
    ["accept-reply-v1", 1],
    ["accept-reply-v1-failure", 1],
    ["admit-linkedin-candidates-v1", 2],
    ["advance-autonomous-sourcing-personas-v1", 2],
    ["advance-autonomous-sourcing-v1", 1],
    ["backfill-market-headcount-v1", 2],
    ["backfill-market-headcount-v1-failure", 1],
    ["build-autonomous-sourcing-target-list-v1", 1],
    ["build-autonomous-sourcing-target-list-v1-failure", 1],
    ["build-context-brain-v1", 3],
    ["build-context-brain-v1-failure", 1],
    ["check-slack-channels-v1", 2],
    ["classify-reply-v1", 1],
    ["classify-reply-v1-failure", 1],
    ["compute-tenure-baselines-v1", 1],
    ["confirm-autonomous-sourcing-target-company-v1", 1],
    ["confirm-autonomous-sourcing-target-company-v1-failure", 1],
    ["connect-client-mailboxes-v1", 1],
    ["deliver-linkedin-actions-v1", 1],
    ["derive-person-career-facts-v1", 1],
    ["dispatch-a2-outbox-v1", 2],
    ["dispatch-a3-company-brain-outbox-v1", 2],
    ["dispatch-outbox-v1", 2],
    ["draft-campaign-copy-v1", 1],
    ["draft-campaign-copy-v1-failure", 1],
    ["draw-sourcing-label-samples-v1", 1],
    ["enqueue-due-company-brain-refreshes-v1", 1],
    ["enqueue-market-data-refresh-v1", 1],
    ["enqueue-market-news-research-v1", 1],
    ["enrich-campaign-member-v1", 1],
    ["enrich-campaign-member-v1-failure", 1],
    ["enrich-publication-v1", 1],
    ["enrol-autonomous-sourcing-roles-v1", 1],
    ["estimate-candidate-compensation-v1", 1],
    ["estimate-candidate-compensation-v1-failure", 1],
    ["evaluate-sourcing-run-v1", 1],
    ["evaluate-sourcing-run-v1-failure", 1],
    ["execute-provider-command-v1", 1],
    ["execute-provider-command-v1-failure", 1],
    ["execute-sourcing-run-v1", 1],
    ["execute-sourcing-run-v1-failure", 1],
    ["execute-sourcing-scan-v1", 1],
    ["execute-sourcing-scan-v1-failure", 1],
    ["extract-context-item-v1", 1],
    ["extract-context-item-v1-failure", 1],
    ["generate-company-brain-v1", 1],
    ["generate-company-brain-v1-failure", 1],
    ["generate-message-draft-v1", 1],
    ["generate-message-draft-v1-failure", 1],
    ["generate-role-brain-diff-v1", 1],
    ["generate-role-brain-diff-v1-failure", 1],
    ["generate-role-brain-v1", 1],
    ["generate-role-brain-v1-failure", 1],
    ["import-linkedin-profiles-v1", 1],
    ["import-linkedin-profiles-v1-failure", 1],
    ["infrastructure-canary", 0],
    ["invite-slack-channel-member-v1", 1],
    ["invite-slack-channel-member-v1-failure", 1],
    ["join-ready-sending-mailboxes-v1", 1],
    ["launch-campaign-v1", 1],
    ["launch-campaign-v1-failure", 1],
    ["notify-calcom-booking-v1", 2],
    ["notify-interested-reply-v1", 2],
    ["notify-interested-reply-v1-failure", 1],
    ["notify-landing-search-request-v1", 2],
    ["observe-linkedin-delivery-v1", 1],
    ["poll-linkedin-inbox-v1", 1],
    ["post-submission-card-v1", 2],
    ["prepare-linkedin-stage-v1", 2],
    ["process-calcom-inbox-v1", 2],
    ["process-linkedin-controls-v1", 1],
    ["process-slack-inbox-v1", 2],
    ["process-webhook-inbox-v1", 2],
    ["project-outcome-events-v1", 1],
    ["provision-role-sending-v1", 2],
    ["provision-slack-channel-v1", 1],
    ["provision-slack-channel-v1-failure", 1],
    ["raise-pending-client-chases-v1", 1],
    ["raise-unbooked-candidate-tasks-v1", 1],
    ["rank-role-target-companies-v1", 1],
    ["reconcile-calcom-bookings-v1", 1],
    ["reconcile-provider-v1", 2],
    ["reconcile-sending-v1", 2],
    ["recover-scoped-sending-stops-v1", 1],
    ["redact-agent-transcripts-v1", 1],
    ["redact-context-items-v1", 1],
    ["redact-filtered-profile-snapshots-v1", 1],
    ["redact-webhook-payloads-v1", 1],
    ["refresh-market-company-enrichment-v1", 1],
    ["refresh-market-company-v1", 1],
    ["refresh-market-company-v1-failure", 1],
    ["refresh-person-profile-v1", 2],
    ["refresh-talent-pool-v1", 1],
    ["release-sends-v1", 1],
    ["renew-google-calendar-channels-v1", 1],
    ["renew-sending-days-v1", 1],
    ["replay-autonomous-sourcing-fit-judgement-v1", 1],
    ["replay-autonomous-sourcing-fit-judgement-v1-failure", 1],
    ["replay-autonomous-sourcing-judgement-v1", 1],
    ["replay-autonomous-sourcing-judgement-v1-failure", 1],
    ["request-linkedin-enrollment-stage-v1", 2],
    ["rescore-sourcing-run-v1", 1],
    ["rescore-sourcing-run-v1-failure", 1],
    ["research-market-news-v1", 1],
    ["research-market-news-v1-failure", 1],
    ["respond-sourcing-chat-v1", 1],
    ["respond-sourcing-chat-v1-failure", 1],
    ["run-autonomous-sourcing-cycle-v1", 1],
    ["run-autonomous-sourcing-cycle-v1-failure", 1],
    ["run-autonomous-sourcing-persona-cycle-v1", 1],
    ["run-autonomous-sourcing-persona-cycle-v1-failure", 1],
    ["run-market-refresh-request-v1", 1],
    ["run-market-refresh-request-v1-failure", 1],
    ["run-role-talent-study-v1", 2],
    ["send-linkedin-reply-v1", 1],
    ["send-triage-reply-v1", 1],
    ["send-triage-reply-v1-failure", 1],
    ["setup-calcom-connection-v1", 2],
    ["stop-enrollment-v1", 2],
    ["sweep-context-requests-v1", 1],
    ["sweep-google-calendar-syncs-v1", 1],
    ["sweep-linkedin-replies-v1", 1],
    ["sweep-talent-intelligence-v1", 1],
    ["sync-google-calendar-v1", 1],
    ["sync-slack-threads-v1", 1],
    ["track-market-company-v1", 1],
    ["track-market-company-v1-failure", 1],
    ["update-autonomous-sourcing-learnings-v1", 1],
    ["update-autonomous-sourcing-learnings-v1-failure", 1],
    ["update-submission-card-v1", 1],
    ["write-autonomous-sourcing-personas-v1", 1],
    ["write-autonomous-sourcing-personas-v1-failure", 1],
  ]);

interface DispatchFixture {
  readonly aggregateId: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly domainName: string;
  readonly id: string;
  readonly memberId: string;
  readonly roleId: string;
  readonly sendingInboxId: string;
}

interface SendingDomainRow {
  readonly failure_code: string | null;
  readonly status: string;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function requireAvailableLocalPorts(
  ports: readonly number[],
  timeoutMilliseconds = 1_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMilliseconds;
  for (const port of ports) {
    const remainingMilliseconds = deadline - Date.now();
    if (remainingMilliseconds <= 0) throw new Error(failureMessage);
    await new Promise<void>((resolve, reject) => {
      const server = createServer();
      const sockets = new Set<Socket>();
      let closing = false;
      let settled = false;
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        server.removeListener("error", fail);
        if (error === undefined) resolve();
        else reject(new Error(failureMessage));
      };
      const fail = (): void => finish(new Error(failureMessage));
      const timeout = setTimeout(() => {
        closing = true;
        try {
          server.close();
          for (const socket of sockets) socket.destroy();
        } catch {
          // The listener may have failed while the deadline fired.
        }
        finish(new Error(failureMessage));
      }, remainingMilliseconds);
      server.once("error", fail);
      server.on("connection", (socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        if (closing) socket.destroy();
      });
      server.listen({ exclusive: true, host: "127.0.0.1", port }, () => {
        server.removeListener("error", fail);
        closing = true;
        server.close((error) => {
          finish(error ?? undefined);
        });
        // Stop accepting first, then evict a client that raced the probe.
        for (const socket of sockets) socket.destroy();
      });
    });
    if (Date.now() >= deadline) throw new Error(failureMessage);
  }
}

interface AvailablePortWaitDependencies {
  readonly now: () => number;
  readonly probe: (
    ports: readonly number[],
    timeoutMilliseconds: number,
  ) => Promise<void>;
  readonly wait: (milliseconds: number) => Promise<void>;
}

const availablePortWaitDependencies: AvailablePortWaitDependencies = {
  now: Date.now,
  probe: requireAvailableLocalPorts,
  wait: delay,
};

export async function waitForAvailableLocalPorts(
  ports: readonly number[],
  timeoutMilliseconds: number,
  dependencies: AvailablePortWaitDependencies = availablePortWaitDependencies,
): Promise<void> {
  const deadline = dependencies.now() + timeoutMilliseconds;
  while (true) {
    const remainingMilliseconds = deadline - dependencies.now();
    if (remainingMilliseconds <= 0) throw new Error(failureMessage);
    try {
      await dependencies.probe(ports, remainingMilliseconds);
      if (dependencies.now() >= deadline) throw new Error(failureMessage);
      return;
    } catch {
      const waitMilliseconds = deadline - dependencies.now();
      if (waitMilliseconds <= 0) throw new Error(failureMessage);
      await dependencies.wait(
        Math.min(pollIntervalMilliseconds, waitMilliseconds),
      );
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseJson(output: string): Record<string, unknown> | undefined {
  try {
    return asRecord(JSON.parse(output));
  } catch {
    return undefined;
  }
}

function startPnpm(
  arguments_: readonly string[],
  environmentOverride: Readonly<Record<string, string>> = {},
): ChildProcess {
  return spawn(pnpmCommand, arguments_, {
    cwd: repositoryRoot,
    detached: process.platform !== "win32",
    env: { ...providerFreeTestEnvironment(), ...environmentOverride },
    stdio: "inherit",
  });
}

function signalChild(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform !== "win32" && child.pid !== undefined) {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    // The process may have exited between the state check and signal.
  }
}

function waitForChildExit(
  child: ChildProcess,
  timeoutMilliseconds: number,
): Promise<readonly [number | null, NodeJS.Signals | null] | null> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve([child.exitCode, child.signalCode] as const);
  }
  return new Promise((resolve) => {
    const handleExit = (
      exitCode: number | null,
      signal: NodeJS.Signals | null,
    ) => {
      clearTimeout(timeout);
      resolve([exitCode, signal] as const);
    };
    const timeout = setTimeout(() => {
      child.removeListener("exit", handleExit);
      resolve(null);
    }, timeoutMilliseconds);
    child.once("exit", handleExit);
  });
}

async function stopChild(
  child: ChildProcess,
  gracefulTimeoutMilliseconds = 5_000,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  signalChild(child, "SIGTERM");
  await waitForChildExit(child, gracefulTimeoutMilliseconds);
  if (child.exitCode === null && child.signalCode === null) {
    signalChild(child, "SIGKILL");
    await waitForChildExit(child, 5_000);
  }
}

async function waitForJson(
  url: string,
  predicate: (body: Record<string, unknown>, response: Response) => boolean,
  child: ChildProcess,
  init?: RequestInit,
): Promise<void> {
  const deadline = Date.now() + startupTimeoutMilliseconds;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(failureMessage);
    }
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(1_000),
      });
      const body = asRecord(await response.json());
      if (body !== undefined && predicate(body, response)) return;
    } catch {
      // The fixed local endpoint is still starting.
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function waitForHttp(url: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + startupTimeoutMilliseconds;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(failureMessage);
    }
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.ok) return;
    } catch {
      // The fixed local endpoint is still starting.
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function runInngestApi(
  pathname: string,
  init?: Readonly<{ body?: string; method?: "GET" | "POST" }>,
): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetch(`http://127.0.0.1:8288/v2${pathname}`, {
      method: init?.method ?? "GET",
      signal: AbortSignal.timeout(5_000),
      ...(init?.body === undefined
        ? {}
        : {
            body: init.body,
            headers: { "content-type": "application/json" },
          }),
    });
    if (!response.ok) return undefined;
    return parseJson(await response.text());
  } catch {
    return undefined;
  }
}

/**
 * Inngest caps one page of the functions listing at 100 entries, so a larger
 * registry is read by following `page.cursor` until `page.hasMore` clears.
 */
export async function registeredFunctionEntries(
  readPage: (
    pathname: string,
  ) => Promise<Record<string, unknown> | undefined> = runInngestApi,
): Promise<readonly unknown[] | undefined> {
  const entries: unknown[] = [];
  let cursor: string | undefined;
  for (let pageNumber = 0; pageNumber < maximumFunctionPages; pageNumber += 1) {
    const query = new URLSearchParams({ limit: String(functionsPageLimit) });
    if (cursor !== undefined) query.set("cursor", cursor);
    const response = await readPage(
      `/apps/${encodeURIComponent(workflowsAppId)}/functions?${query.toString()}`,
    );
    if (response === undefined || !Array.isArray(response.data)) {
      return undefined;
    }
    entries.push(...(response.data as unknown[]));
    const page = asRecord(response.page);
    if (page?.hasMore !== true) return entries;
    if (typeof page.cursor !== "string" || page.cursor === "") {
      return undefined;
    }
    cursor = page.cursor;
  }
  return undefined;
}

function registeredFunctions(
  data: readonly unknown[] | undefined,
): readonly (readonly [string, number])[] | undefined {
  if (data === undefined) return undefined;
  const functions: (readonly [string, number])[] = [];
  for (const entry of data) {
    const record = asRecord(entry);
    const app = asRecord(record?.app);
    // A triggerless function is listed without a `triggers` key at all.
    const triggers = record?.triggers ?? [];
    if (
      record === undefined ||
      app?.id !== workflowsAppId ||
      typeof record.id !== "string" ||
      record.slug !== record.id ||
      !Array.isArray(triggers)
    ) {
      return undefined;
    }
    functions.push([record.id, triggers.length]);
  }
  return functions.sort(([left], [right]) => left.localeCompare(right));
}

/**
 * The dev server syncs the app after it starts, so the registry is polled until
 * it lists exactly the expected functions with their trigger counts.
 */
async function verifyRegisteredFunctions(): Promise<void> {
  const deadline = Date.now() + startupTimeoutMilliseconds;
  while (Date.now() < deadline) {
    const functions = registeredFunctions(await registeredFunctionEntries());
    if (
      functions !== undefined &&
      JSON.stringify(functions) ===
        JSON.stringify(workflowRuntimeExpectedFunctions)
    ) {
      return;
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

interface InvokeFunctionDependencies {
  readonly now: () => number;
  readonly fetchApi: typeof fetch;
  readonly wait: (milliseconds: number) => Promise<void>;
}

const invokeFunctionDependencies: InvokeFunctionDependencies = {
  now: Date.now,
  fetchApi: fetch,
  wait: delay,
};

export async function invokeFunction(
  functionId: string,
  dependencies: InvokeFunctionDependencies = invokeFunctionDependencies,
): Promise<string> {
  const deadline = dependencies.now() + startupTimeoutMilliseconds;
  const body = JSON.stringify({ data: {}, idempotencyKey: randomUUID() });
  while (dependencies.now() < deadline) {
    try {
      const response = await dependencies.fetchApi(
        `http://127.0.0.1:8288/v2/apps/${encodeURIComponent(workflowsAppId)}/functions/${encodeURIComponent(functionId)}/invoke`,
        {
          body,
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: AbortSignal.timeout(5_000),
        },
      );
      // Pinned Inngest 1.44.0 returns the original runId with 409 when the
      // invoke event already scheduled it. Recover that same invocation;
      // neither an uncertain response nor a retry may create another run.
      if (response.ok || response.status === 409) {
        const envelope = parseJson(await response.text());
        const runId = asRecord(envelope?.data)?.runId;
        if (
          typeof runId === "string" &&
          /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u.test(runId) &&
          runId !== "00000000000000000000000000"
        )
          return runId;
      }
    } catch {
      // Reuse the same key after an ambiguous transport response.
    }
    await dependencies.wait(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

interface CompletedRunDependencies {
  readonly now: () => number;
  readonly read: (
    runId: string,
  ) =>
    | Promise<Record<string, unknown> | undefined>
    | Record<string, unknown>
    | undefined;
  readonly wait: (milliseconds: number) => Promise<void>;
}

const completedRunDependencies: CompletedRunDependencies = {
  now: Date.now,
  read: (runId) =>
    runInngestApi(`/runs/${encodeURIComponent(runId)}?includeOutput=true`),
  wait: delay,
};

export async function waitForCompletedRun(
  runId: string,
  functionId: string,
  timeoutMilliseconds: number,
  dependencies: CompletedRunDependencies = completedRunDependencies,
  outputReady: (output: Readonly<Record<string, unknown>>) => boolean = () =>
    true,
): Promise<Record<string, unknown> | undefined> {
  const deadline = dependencies.now() + timeoutMilliseconds;
  while (dependencies.now() < deadline) {
    const response = await dependencies.read(runId);
    const data = asRecord(response?.data);
    if (data?.status === "COMPLETED") {
      const app = asRecord(data.app);
      const function_ = asRecord(data.function);
      if (app?.id !== workflowsAppId || function_?.id !== functionId) {
        throw new Error(failureMessage);
      }
      // The local API can expose COMPLETED before its final-output projection.
      // Poll this same run until the caller's required shape is present; callers
      // still validate the values, and an incomplete projection cannot pass.
      const output = asRecord(data.output);
      if (output === undefined || !outputReady(output)) {
        await dependencies.wait(pollIntervalMilliseconds);
        continue;
      }
      return output;
    }
    if (data?.status === "FAILED" || data?.status === "CANCELLED") {
      throw new Error(failureMessage);
    }
    await dependencies.wait(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function verifyCanaryRun(runId: string): Promise<void> {
  const output = await waitForCompletedRun(
    runId,
    "infrastructure-canary",
    startupTimeoutMilliseconds,
    completedRunDependencies,
    (output) => typeof output.status === "string",
  );
  if (output?.status !== "ok") throw new Error(failureMessage);
}

export async function verifyDispatchRun(
  runId: string,
  dependencies: CompletedRunDependencies = completedRunDependencies,
): Promise<void> {
  const output = await waitForCompletedRun(
    runId,
    dispatcherFunctionId,
    dispatchTimeoutMilliseconds,
    dependencies,
    (output) => typeof output.publishedCount === "number",
  );
  const publishedCount = output?.publishedCount;
  // A scheduled dispatcher may publish the fixture before this explicit run.
  // The fixture's succeeded receipt is checked separately by the caller.
  if (typeof publishedCount !== "number" || publishedCount < 0) {
    throw new Error(failureMessage);
  }
}

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready") {
    throw new Error(failureMessage);
  }
}

/**
 * The setup event names a real sending domain, so the provisioner the
 * dispatcher hands it to has an intent to load and a row to fail closed.
 */
function createDispatchFixture(): DispatchFixture {
  return {
    aggregateId: randomUUID(),
    companyId: randomUUID(),
    correlationId: randomUUID(),
    domainName: `runtime-lane-${randomUUID().slice(0, 8)}.example.invalid`,
    id: randomUUID(),
    memberId: randomUUID(),
    roleId: randomUUID(),
    sendingInboxId: randomUUID(),
  };
}

async function insertDispatchFixture(
  owner: Client,
  fixture: DispatchFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (id, email, display_name)
       values ($1::uuid, $2::text, 'Runtime Lane Member')`,
      [fixture.memberId, `member@${fixture.domainName}`],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Runtime Lane Company', $2::text, 'America/New_York',
         $3::uuid
       )`,
      [fixture.companyId, fixture.domainName, fixture.memberId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 'Runtime Lane Role', 'active',
         'America/New_York', $3::uuid
       )`,
      [fixture.roleId, fixture.companyId, fixture.memberId],
    );
    await owner.query(
      `insert into app.company_sending_domains (
         id, company_id, domain_name, forwarding_domain
       ) values (
         $1::uuid, $2::uuid, $3::extensions.citext, 'https://client.example.invalid/'
       )`,
      [fixture.aggregateId, fixture.companyId, fixture.domainName],
    );
    await owner.query(
      `insert into app.sending_domains (
         id, company_id, role_id, domain_name, status, ordered_at,
         created_by_member_id, company_sending_domain_id
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4::text, 'requested',
         pg_catalog.transaction_timestamp(), $5::uuid, $1::uuid
       )`,
      [
        fixture.aggregateId,
        fixture.companyId,
        fixture.roleId,
        fixture.domainName,
        fixture.memberId,
      ],
    );
    await owner.query(
      `insert into app.sending_inboxes (
         id, sending_domain_id, company_id, local_part, email,
         first_name, last_name, title, warmup_status
       ) values (
         $1::uuid, $2::uuid, $3::uuid, 'first', $4::text,
         'Runtime', 'Mailbox', 'Runtime Title', 'not_started'
       )`,
      [
        fixture.sendingInboxId,
        fixture.aggregateId,
        fixture.companyId,
        `first@${fixture.domainName}`,
      ],
    );
    await owner.query(
      `insert into app.outbox_events (
         id, aggregate_type, aggregate_id, event_type, payload_json,
         payload_schema_version, idempotency_key, correlation_id
       ) values (
         $1::uuid, 'sending_domain'::text, $2::uuid, $3::text, $4::jsonb,
         1, $5::text, $6::uuid
       )`,
      [
        fixture.id,
        fixture.aggregateId,
        dispatchFixtureEventType,
        JSON.stringify({
          candidacyId: null,
          causationId: null,
          companyId: fixture.companyId,
          correlationId: fixture.correlationId,
          outboxEventId: fixture.id,
          recordId: fixture.aggregateId,
          roleId: fixture.roleId,
          schemaVersion: 1,
        }),
        `workflow-runtime:sending_domain:${fixture.id}`,
        fixture.correlationId,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function readDispatchFixtureStatus(
  owner: Client,
  fixtureId: string,
): Promise<string | undefined> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<{ readonly status: string }>(
      `select event_row.status::text
       from app.outbox_events as event_row
       where event_row.id = $1::uuid`,
      [fixtureId],
    );
    await owner.query("commit");
    return result.rows[0]?.status;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * The row must reach `succeeded` through the dispatcher; a dead letter is a
 * definite failure and is reported without waiting for the timeout.
 */
async function waitForDispatchFixturePublished(
  owner: Client,
  fixtureId: string,
): Promise<void> {
  const deadline = Date.now() + dispatchTimeoutMilliseconds;
  while (Date.now() < deadline) {
    const status = await readDispatchFixtureStatus(owner, fixtureId);
    if (status === "succeeded") return;
    if (status === undefined || status === "dead_lettered") {
      throw new Error(failureMessage);
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function readSendingDomain(
  owner: Client,
  sendingDomainId: string,
): Promise<SendingDomainRow | undefined> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<SendingDomainRow>(
      `select domain_row.status::text, domain_row.failure_code
       from app.sending_domains as domain_row
       where domain_row.id = $1::uuid`,
      [sendingDomainId],
    );
    await owner.query("commit");
    return result.rows[0];
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * The lane runs without `INSTANTLY_API_KEY`, so the provisioner the published
 * event reaches must fail the domain closed rather than order anything. Any
 * other terminal status is a definite failure and is reported at once.
 */
async function waitForDomainFailedClosed(
  owner: Client,
  sendingDomainId: string,
): Promise<void> {
  const deadline = Date.now() + dispatchTimeoutMilliseconds;
  while (Date.now() < deadline) {
    const domain = await readSendingDomain(owner, sendingDomainId);
    if (domain === undefined) throw new Error(failureMessage);
    if (domain.status === "failed") {
      if (domain.failure_code !== "provider_not_configured") {
        throw new Error(failureMessage);
      }
      return;
    }
    if (domain.status !== "requested") throw new Error(failureMessage);
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function removeDispatchFixture(
  owner: Client,
  fixture: DispatchFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    // Outbox payloads are immutable by trigger; the lane owns this row, so the
    // cleanup runs with triggers disabled the way the worker lane does.
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.operator_tasks as task_row
       where task_row.dedupe_key = $1::text
         or task_row.dedupe_key like $2::text`,
      [`outbox_event:${fixture.id}`, `provider_effect:%:${fixture.id}`],
    );
    await owner.query(
      `delete from app.idempotency_records as effect_row
       where effect_row.scope like 'provider_effect:%'
         and pg_catalog.right(effect_row.idempotency_key, 36) = $1::text`,
      [fixture.id],
    );
    await owner.query(
      `delete from app.outbox_events as event_row
       where event_row.id = $1::uuid`,
      [fixture.id],
    );
    await owner.query(
      `delete from app.sending_inboxes as inbox_row
       where inbox_row.id = $1::uuid`,
      [fixture.sendingInboxId],
    );
    await owner.query(
      `delete from app.sending_domains as domain_row
       where domain_row.id = $1::uuid`,
      [fixture.aggregateId],
    );
    // Restore normal constraint enforcement so the remaining cleanup cascades
    // through every dependent row instead of leaving them orphaned.
    await owner.query("reset role");
    await owner.query("set local session_replication_role = origin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.roles as role_row where role_row.id = $1::uuid`,
      [fixture.roleId],
    );
    await owner.query(
      "delete from app.company_sending_domains where company_id=$1::uuid",
      [fixture.companyId],
    );
    await owner.query(
      `delete from app.companies as company_row
       where company_row.id = $1::uuid`,
      [fixture.companyId],
    );
    await owner.query(
      `delete from app.members as member_row where member_row.id = $1::uuid`,
      [fixture.memberId],
    );
    await owner.query("commit");
    // Issuing the delete is not evidence the row is gone, and this row is the
    // one whose survival costs the next run rather than this one:
    // apps/web/e2e/local-auth-runtime.ts refuses every browser session while an
    // unexpected Member exists, so it fails the browser suite entire, naming
    // neither this lane nor this fixture.
    await owner.query("set role provena_migrator");
    const remaining = await owner.query<{ readonly count: string }>(
      `select count(*)::text as count
       from app.members as member_row where member_row.id = $1::uuid`,
      [fixture.memberId],
    );
    await owner.query("reset role");
    if (remaining.rows[0]?.count !== "0") throw new Error(failureMessage);
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

interface ProviderConnectionRow {
  readonly id: string;
  readonly provider: "instantly" | "crust" | "exa";
  readonly last_error_code: string | null;
  readonly status: string;
  readonly has_admission_proof: boolean;
  readonly discovery_settled: boolean;
}

async function readGlobalConnections(
  owner: Client,
): Promise<readonly ProviderConnectionRow[]> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<ProviderConnectionRow>(
      `select id,provider::text,status::text,last_error_code,
       config_json ? 'contactEnrichmentAdmissionV1' as has_admission_proof,
       coalesce(config_json->'contactEnrichmentDiscoveryV1'->>'phase'='settled',false) as discovery_settled
       from app.provider_connections where provider in ('instantly','crust','exa')
       and scope_type='global' and scope_key='global' order by provider`,
    );
    await owner.query("commit");
    if (result.rows.length > 3) throw new Error(failureMessage);
    return result.rows;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function verifyReconcileRun(runId: string): Promise<void> {
  const output = await waitForCompletedRun(
    runId,
    reconcilerFunctionId,
    dispatchTimeoutMilliseconds,
    completedRunDependencies,
    (output) =>
      typeof output.probed === "number" && typeof output.observed === "number",
  );
  if (output?.probed !== 0 || output.observed !== 0)
    throw new Error(failureMessage);
}

/** The global Instantly, Crust and Exa connections and the contact, Crust and
 * Exa rate gates must be absent before this process starts the provider-free
 * cron. Cleanup runs only after its owned servers have stopped. */
async function openProviderReconcileFixture() {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new Error(failureMessage);
  const owner = new Client({
    application_name: "provena_workflow_runtime_verify_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let ownerConnected = false;
  const observedIds = new Map<string, string>();
  try {
    await requireReadyTopology(prepared.session.runtime);
    await owner.connect();
    ownerConnected = true;
    if ((await readGlobalConnections(owner)).length !== 0)
      throw new Error(failureMessage);
    await owner.query("begin transaction read only");
    try {
      await owner.query("set local role provena_migrator");
      const gate = await owner.query<{ count: string }>(
        `select ((select count(*) from app.enrichment_call_gate) +
          (select count(*) from app.crust_token_rate_gate) +
          (select count(*) from app.exa_rate_gate))::text as count`,
      );
      if (gate.rows[0]?.count !== "0") throw new Error(failureMessage);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  } catch {
    if (ownerConnected) await owner.end();
    prepared.session.dispose();
    throw new Error(failureMessage);
  }
  // The later outbox verifier acquires its own checked lifecycle capability.
  // Keep only the database handle while owned servers run, not a nested lease.
  if (!prepared.session.dispose()) {
    await owner.end();
    throw new Error(failureMessage);
  }
  return {
    async verify(): Promise<void> {
      await verifyReconcileRun(await invokeFunction(reconcilerFunctionId));
      // The first sync creates the no-key connections concurrently with health
      // evaluation. Repeat after they exist so the health cursor and its scoped
      // cleanup are exercised regardless of which first step won that race.
      await verifyReconcileRun(await invokeFunction(reconcilerFunctionId));
      const rows = await readGlobalConnections(owner);
      for (const row of rows) observedIds.set(row.provider, row.id);
      // The reconciler creates the Instantly and Crust rows only; the Exa row
      // is created lazily by a scan or chat lookup, which this lane never
      // runs, so one here is residue of another lane and a failure.
      if (
        rows.length !== 2 ||
        rows.some(
          (row) =>
            row.provider === "exa" ||
            row.status !== "disconnected" ||
            row.last_error_code !== "provider_not_configured" ||
            row.has_admission_proof ||
            (row.provider === "crust" && !row.discovery_settled),
        )
      )
        throw new Error(failureMessage);
      // The Sending reconciler's */5 cron opens a command-recovery cursor on
      // any unrevoked global Instantly connection, disconnected or not, so a
      // boundary inside the server window gives the fixture one. Run it here
      // so cleanup meets that cursor on every run rather than one in twenty.
      // The run's summary carries no command-recovery count, so prove the
      // cursor itself exists rather than trusting a completed run.
      await waitForCompletedRun(
        await invokeFunction(sendingReconcilerFunctionId),
        sendingReconcilerFunctionId,
        dispatchTimeoutMilliseconds,
        completedRunDependencies,
        (output) => typeof output.controlCandidates === "number",
      );
      await owner.query("begin transaction read only");
      try {
        await owner.query("set local role provena_migrator");
        const attempts = await owner.query<{ count: string }>(
          "select count(*)::text as count from app.enrichment_attempts where provider_connection_id=any($1::uuid[])",
          [rows.map((row) => row.id)],
        );
        if (attempts.rows[0]?.count !== "0") throw new Error(failureMessage);
        const commandCursors = await owner.query<{ count: string }>(
          `select count(*)::text as count from app.integration_sync_cursors
           where provider_connection_id=$1::uuid
             and resource_type='sending_interactive_command_recovery'
             and cursor_json='{}'::jsonb
             and lease_owner is null and lease_expires_at is null`,
          [observedIds.get("instantly")],
        );
        if (commandCursors.rows[0]?.count !== "1")
          throw new Error(failureMessage);
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
    },
    async dispose(quiescent: boolean): Promise<void> {
      let failed = !quiescent;
      const cleanup = quiescent ? prepareLocalSupabaseSession() : null;
      try {
        if (!quiescent) return;
        if (cleanup === null || !("session" in cleanup))
          throw new Error(failureMessage);
        await requireReadyTopology(cleanup.session.runtime);
        const rows = await readGlobalConnections(owner);
        for (const row of rows) {
          const observed = observedIds.get(row.provider);
          if (observed !== undefined && observed !== row.id)
            throw new Error(failureMessage);
          observedIds.set(row.provider, row.id);
        }
        const ids = [...observedIds.values()];
        await owner.query("begin");
        try {
          // Only this disposable no-key lane's newly created UUIDs. Its safe
          // M5 audit is immutable to runtime roles; use the existing local
          // recovery fixture convention, scoped to this cleanup transaction.
          await owner.query("set local session_replication_role = replica");
          await owner.query("set local role provena_migrator");
          await owner.query(
            "delete from app.audit_events where resource_type='provider_connection' and resource_id=any($1::uuid[])",
            [ids],
          );
          await owner.query("reset role");
          await owner.query("set local session_replication_role = origin");
          await owner.query("set local role provena_migrator");
          // The empty-state preflight established ownership of both lazily
          // created gates. Servers are quiescent; remove only a settled no-key
          // discovery row with no pacing, permit, attempt, or work liability.
          await owner.query(`delete from app.crust_token_rate_gate where singleton
            and discovery_probe_token is null and discovery_permit_expires_at is null
            and discovery_token_limit_rpm is null and cooldown_until is null
            and (last_endpoint is null or last_endpoint='discovery')
            and next_allowed_at<=clock_timestamp()
            and not exists(
              select 1 from app.enrichment_call_gate
              where permit_id is not null
            )`);
          // The Exa gate is lazy too (admit_exa_request creates it). Remove
          // only an idle singleton: no cooldown and no pacing still ahead.
          await owner.query(`delete from app.exa_rate_gate where singleton
            and cooldown_until is null and next_allowed_at<=clock_timestamp()`);
          // Health evaluation and Sending command recovery each own a fair
          // cursor even with no candidates. Both belong to this fixture's newly
          // created connection; remove only those idle cursors, and only a
          // command cursor that never advanced past a real transition, after
          // the workers are quiescent and before their FK parent.
          await owner.query(
            `delete from app.integration_sync_cursors
             where provider_connection_id=any($1::uuid[])
               and lease_owner is null and lease_expires_at is null
               and (resource_type='mailbox_health_evaluation_v1'
                 or (resource_type='sending_interactive_command_recovery'
                   and cursor_json='{}'::jsonb))`,
            [ids],
          );
          await owner.query(
            "delete from app.provider_connections where id=any($1::uuid[])",
            [ids],
          );
          // Never erase a contact permit, cooldown, or work liability.
          await owner.query(`delete from app.enrichment_call_gate where singleton
            and permit_id is null and work_item_id is null and claim_token is null
            and acquired_at is null and expires_at is null and last_released_at is null
            and next_allowed_at='-infinity'::timestamptz and cooldown_until is null
            and not exists(select 1 from app.enrichment_work_items)
            and not exists(select 1 from app.enrichment_attempts)`);
          const residue = await owner.query<{ count: string }>(
            `select ((select count(*) from app.provider_connections where id=any($1::uuid[])) +
              (select count(*) from app.audit_events where resource_type='provider_connection' and resource_id=any($1::uuid[])) +
              (select count(*) from app.integration_sync_cursors where provider_connection_id=any($1::uuid[])) +
              (select count(*) from app.enrichment_call_gate) +
              (select count(*) from app.crust_token_rate_gate) +
              (select count(*) from app.exa_rate_gate))::text as count`,
            [ids],
          );
          if (residue.rows[0]?.count !== "0") throw new Error(failureMessage);
          await owner.query("commit");
        } catch (error) {
          await owner.query("rollback").catch(() => undefined);
          throw error;
        }
        if ((await readGlobalConnections(owner)).length !== 0)
          throw new Error(failureMessage);
      } catch (caught) {
        console.error(
          `Provider reconcile cleanup failed: ${describeCaughtDiagnostic(caught)}.`,
        );
        failed = true;
      } finally {
        await owner.end().catch(() => {
          failed = true;
        });
        if (
          cleanup !== null &&
          "session" in cleanup &&
          !cleanup.session.dispose()
        )
          failed = true;
        if (failed) throw new Error(failureMessage);
      }
    },
  };
}

async function verifyOutboxDispatch(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new Error(failureMessage);

  const owner = new Client({
    application_name: "provena_workflow_runtime_verify_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const fixture = createDispatchFixture();
  let ownerConnected = false;
  let fixtureInserted = false;
  let failed = false;

  try {
    await requireReadyTopology(prepared.session.runtime);
    await owner.connect();
    ownerConnected = true;
    await insertDispatchFixture(owner, fixture);
    fixtureInserted = true;
    const runId = await invokeFunction(dispatcherFunctionId);
    await waitForDispatchFixturePublished(owner, fixture.id);
    await verifyDispatchRun(runId);
    await waitForDomainFailedClosed(owner, fixture.aggregateId);
  } catch {
    failed = true;
  } finally {
    if (ownerConnected && fixtureInserted) {
      await removeDispatchFixture(owner, fixture).catch((caught: unknown) => {
        // Reported rather than thrown: this runs while the scenario's own error
        // is travelling, and a throw here would replace it outright.
        console.error(
          `Outbox dispatch cleanup failed: ${describeCaughtDiagnostic(caught)}.`,
        );
        failed = true;
      });
    }
    if (ownerConnected) await owner.end().catch(() => (failed = true));
    if (!prepared.session.dispose()) failed = true;
  }

  if (failed) throw new Error(failureMessage);
}

/** Carries only the closed diagnostic; its message stays the fixed refusal. */
export class WorkflowRuntimeCheckFailure extends Error {
  readonly diagnostic: WorkflowRuntimeFailureDiagnostic;

  constructor(diagnostic: WorkflowRuntimeFailureDiagnostic) {
    super(failureMessage);
    this.name = "WorkflowRuntimeCheckFailure";
    this.diagnostic = diagnostic;
  }
}

type DiagnosticReport = (line: string) => void;

const reportDiagnostic: DiagnosticReport = (line) => console.error(line);

/**
 * Reports at the moment of refusal rather than at the top level: the smoke
 * test's `finally` stops servers and cleans fixtures, and a refusal there would
 * replace the in-flight error, so the first line printed is the root cause.
 */
function refuseWorkflowRuntimeCheck(
  diagnostic: WorkflowRuntimeFailureDiagnostic,
  report: DiagnosticReport = reportDiagnostic,
): never {
  report(formatWorkflowRuntimeFailure(diagnostic));
  throw new WorkflowRuntimeCheckFailure(diagnostic);
}

export async function runWorkflowRuntimeCheck<T>(
  check: WorkflowRuntimeCheck,
  operation: () => Promise<T>,
  report: DiagnosticReport = reportDiagnostic,
): Promise<T> {
  try {
    return await operation();
  } catch (caught) {
    if (caught instanceof WorkflowRuntimeCheckFailure) throw caught;
    return refuseWorkflowRuntimeCheck(
      {
        cause: describeCaughtDiagnostic(caught),
        check,
        reason: "failed",
        stage: null,
        step: null,
      },
      report,
    );
  }
}

const childStderrHeadLimit = 16_384;
const childStderrDrainMilliseconds = 1_000;

interface IntegrationChildOptions {
  readonly gracefulStopMilliseconds?: number;
  readonly report?: DiagnosticReport;
  readonly timeoutMilliseconds?: number;
}

/**
 * The Company Brain and Role Brain lanes need test-only fakes and
 * Inngest's function engine, neither of which is reachable from the production
 * composition root. Each runs under React's server condition, and only its exit
 * status and its one closed failure marker cross back to this process.
 */
export async function runWorkflowRuntimeIntegrationChild(
  check: WorkflowRuntimeCheck,
  arguments_: readonly string[],
  options: IntegrationChildOptions = {},
): Promise<void> {
  const child = spawn(
    process.execPath,
    ["--conditions=react-server", "--import", "tsx", ...arguments_],
    {
      cwd: repositoryRoot,
      detached: process.platform !== "win32",
      env: providerFreeTestEnvironment(),
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  // Only the head is kept: the first marker is the root cause, and anything a
  // child prints after it cannot grow this process's memory.
  let stderrHead = "";
  const stderrClosed = new Promise<void>((resolve) => {
    const stderr = child.stderr;
    if (stderr === null) {
      resolve();
      return;
    }
    stderr.setEncoding("utf8");
    stderr.on("data", (chunk: string) => {
      if (stderrHead.length < childStderrHeadLimit)
        stderrHead = (stderrHead + chunk).slice(0, childStderrHeadLimit);
    });
    stderr.once("close", resolve);
  });
  const result = await waitForChildExit(
    child,
    options.timeoutMilliseconds ?? dispatchTimeoutMilliseconds,
  );
  if (result === null) await stopChild(child, options.gracefulStopMilliseconds);
  // `exit` can precede the last stderr chunk; wait briefly for the pipe.
  await Promise.race([
    stderrClosed,
    new Promise<void>((resolve) => {
      setTimeout(resolve, childStderrDrainMilliseconds).unref();
    }),
  ]);
  const reason = childExitFailureReason(result);
  if (reason === null) return;
  refuseWorkflowRuntimeCheck(
    { check, reason, ...parseWorkflowRuntimeChildFailure(stderrHead) },
    options.report,
  );
}

function integrationModuleArguments(
  modulePath: string,
  exportName: string,
): readonly string[] {
  return [
    "--input-type=module",
    "--eval",
    `const check = await import("${modulePath}"); await check.${exportName}();`,
  ];
}

/** Run the protected Company retry through its real SQL producer and A3 port. */
async function verifyCompanyBrainRetryDispatch(): Promise<void> {
  await runWorkflowRuntimeIntegrationChild(
    "company-brain-retry-dispatch",
    integrationModuleArguments(
      companyBrainRetryIntegrationModule,
      "verifyCompanyBrainRetryDispatchIntegration",
    ),
  );
}

/** Run protected A2 transcript and initial generation through persisted state. */
async function verifyRoleBrainGeneration(): Promise<void> {
  await runWorkflowRuntimeIntegrationChild(
    "role-brain-generation",
    integrationModuleArguments(
      roleBrainGenerationIntegrationModule,
      "verifyRoleBrainGenerationIntegration",
    ),
  );
}

/** Run protected A2 intent through the dispatcher and provider-free worker. */
async function verifyRoleBrainDiff(): Promise<void> {
  await runWorkflowRuntimeIntegrationChild(
    "role-brain-diff",
    integrationModuleArguments(
      roleBrainDiffIntegrationModule,
      "verifyRoleBrainDiffIntegration",
    ),
  );
}

/** Rank a fixture Role from its brief to its list through the real dispatcher
 * and worker; it reads stored rows only and calls no provider. */
async function verifyRoleTargetRanking(): Promise<void> {
  await runWorkflowRuntimeIntegrationChild(
    "role-target-ranking",
    integrationModuleArguments(
      roleTargetRankingIntegrationModule,
      "verifyRoleTargetRankingIntegration",
    ),
  );
}

/** Run extracted client facts and web research through the real build function and the
 * publication door with a fake model. */
async function verifyContextBrainBuild(): Promise<void> {
  await runWorkflowRuntimeIntegrationChild(
    "context-brain-build",
    integrationModuleArguments(
      contextBrainBuildIntegrationModule,
      "verifyContextBrainBuildIntegration",
    ),
  );
}

/**
 * Run the simulated client assistant through the connector's real OAuth routes and tools over HTTP,
 * for two connections of one Company. The provider-free policy keeps the connector's gate closed, so
 * this check starts its own workflows server with the gate on and stops it before the main server
 * starts; no other check or server sees the gate open.
 */
async function verifySimulatedAssistant(): Promise<void> {
  await runWorkflowRuntimeCheck("simulated-assistant", async () => {
    const workflows = startPnpm(["--filter", "@provena/workflows", "start"], {
      MCP_CONNECT_ENABLED: "1",
    });
    try {
      await waitForJson(
        "http://127.0.0.1:3001/api/health",
        (body, response) => response.status === 200 && body.status === "ok",
        workflows,
      );
      // The discovery document answers only with the gate on, so this also proves the override took.
      await waitForJson(
        "http://127.0.0.1:3001/.well-known/oauth-authorization-server",
        (body, response) =>
          response.status === 200 && typeof body.issuer === "string",
        workflows,
      );
      await runWorkflowRuntimeIntegrationChild(
        "simulated-assistant",
        integrationModuleArguments(
          simulatedAssistantIntegrationModule,
          "verifySimulatedAssistantIntegration",
        ),
        {
          timeoutMilliseconds: simulatedAssistantIntegrationTimeoutMilliseconds,
        },
      );
    } finally {
      await stopChild(workflows);
    }
    await waitForAvailableLocalPorts([3_001], portReleaseTimeoutMilliseconds);
  });
}

/** Run persisted chat turns through the real dispatcher and worker with a fake
 * agent and fake tool ports. */
async function verifySourcingChat(): Promise<void> {
  await runWorkflowRuntimeIntegrationChild(
    "sourcing-chat",
    integrationModuleArguments(
      sourcingChatIntegrationModule,
      "verifySourcingChatIntegration",
    ),
  );
}

/** Run F6's persisted request through the real dispatcher and worker with an
 * injected fake search adapter. */
async function verifySourcingRun(): Promise<void> {
  await runWorkflowRuntimeIntegrationChild(
    "sourcing-run",
    integrationModuleArguments(
      sourcingRunIntegrationModule,
      "verifySourcingRunIntegration",
    ),
  );
}

/** Run a role_personas round from its start command to stored results awaiting judgement, through
 * the real dispatcher and doors with fake providers. */
async function verifyAutonomousSourcingPersonaCycle(): Promise<void> {
  await runWorkflowRuntimeIntegrationChild(
    "autonomous-sourcing-persona-cycle",
    integrationModuleArguments(
      autonomousSourcingPersonaCycleIntegrationModule,
      "verifyAutonomousSourcingPersonaCycleIntegration",
    ),
  );
}

/** Start a Role by itself from the go-live date, through the cron function, the real dispatcher and
 * doors, and open its first persona round with fake providers. */
async function verifyAutonomousSourcingAutoStart(): Promise<void> {
  await runWorkflowRuntimeIntegrationChild(
    "autonomous-sourcing-auto-start",
    integrationModuleArguments(
      autonomousSourcingAutoStartIntegrationModule,
      "verifyAutonomousSourcingAutoStartIntegration",
    ),
  );
}

/** Only the child verifier's fixed diagnostic labels may leave its stderr. */
export function parseEnrichmentIntegrationFailureStage(
  stderr: string,
): string | null {
  return (
    /(?:^|\n)provena_enrichment_runtime_stage:(prepare|topology|empty-state|exercise|cleanup)\r?\n/u.exec(
      stderr,
    )?.[1] ?? null
  );
}

export function formatEnrollmentControlIntegrationDiagnostic(
  reason: string,
  stderr: string,
): string {
  const heading = `Enrollment-control integration ${reason}.`;
  const tail = stderr.slice(-4_096);
  return tail === "" ? heading : `${heading}\n${tail}`;
}

/** Real enrichment SQL and worker factories; only provider/transport I/O is fake. */
async function verifyEnrichment(): Promise<void> {
  const child = spawn(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      `const check = await import("${enrichmentIntegrationModule}"); await check.verifyEnrichmentIntegration();`,
    ],
    {
      cwd: repositoryRoot,
      detached: process.platform !== "win32",
      env: providerFreeTestEnvironment(),
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let diagnosticTail = "";
  let failureStage: string | null = null;
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    diagnosticTail = (diagnosticTail + chunk).slice(-2_048);
    failureStage =
      parseEnrichmentIntegrationFailureStage(diagnosticTail) ?? failureStage;
  });
  const result = await waitForChildExit(
    child,
    enrichmentIntegrationTimeoutMilliseconds,
  );
  // A killed child has printed no stage, so reporting the stage alone says
  // nothing about a timeout — which is the one failure the stage cannot name.
  const report = (reason: string): void => {
    console.error(`Enrichment integration ${reason}.`);
    if (diagnosticTail !== "") console.error(diagnosticTail);
  };
  if (result === null) {
    await stopChild(child, enrichmentCleanupTimeoutMilliseconds);
    report(
      `exceeded ${enrichmentIntegrationTimeoutMilliseconds}ms at ${failureStage ?? "an unreported stage"}`,
    );
  }
  const reason = childExitFailureReason(result);
  if (reason === null) return;
  if (result !== null)
    report(`failed at ${failureStage ?? "an unreported stage"}`);
  refuseWorkflowRuntimeCheck({
    cause: null,
    check: "enrichment",
    reason,
    stage: null,
    step: null,
  });
}

/** Run one durable Stop and its readback recovery through real M11 SQL. */
async function verifyEnrollmentControl(): Promise<void> {
  const child = spawn(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      `const check = await import("${enrollmentControlIntegrationModule}"); await check.verifyEnrollmentControlIntegration();`,
    ],
    {
      cwd: repositoryRoot,
      detached: process.platform !== "win32",
      env: providerFreeTestEnvironment(),
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let diagnosticTail = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    diagnosticTail = (diagnosticTail + chunk).slice(-4_096);
  });
  const report = (reason: string): void => {
    console.error(
      formatEnrollmentControlIntegrationDiagnostic(reason, diagnosticTail),
    );
  };
  const result = await waitForChildExit(child, dispatchTimeoutMilliseconds);
  if (result === null) {
    await stopChild(child);
    report(`exceeded ${dispatchTimeoutMilliseconds}ms`);
  }
  const reason = childExitFailureReason(result);
  if (reason === null) return;
  if (result !== null)
    report(
      `failed with exit ${String(result[0])} and signal ${String(result[1])}`,
    );
  refuseWorkflowRuntimeCheck({
    cause: null,
    check: "enrollment-control",
    reason,
    stage: null,
    step: null,
  });
}

/** Real authenticated route, worker repository and processor over local PostgreSQL. */
async function verifySendingWebhook(): Promise<void> {
  const child = spawn(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      `const check = await import("${sendingWebhookIntegrationModule}"); await check.verifySendingWebhookIntegration();`,
    ],
    {
      cwd: repositoryRoot,
      detached: process.platform !== "win32",
      env: providerFreeTestEnvironment(),
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let diagnosticTail = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    diagnosticTail = (diagnosticTail + chunk).slice(-4_096);
  });
  const result = await waitForChildExit(child, dispatchTimeoutMilliseconds);
  if (result === null) {
    await stopChild(child);
    console.error("Sending-webhook integration exceeded its deadline.");
  }
  const reason = childExitFailureReason(result);
  if (reason === null) return;
  if (result !== null)
    console.error(
      `Sending-webhook integration failed with exit ${String(result[0])} and signal ${String(result[1])}.`,
    );
  if (diagnosticTail !== "") console.error(diagnosticTail);
  refuseWorkflowRuntimeCheck({
    cause: null,
    check: "sending-webhook",
    reason,
    stage: null,
    step: null,
  });
}

/** One same-identity journey through the checked Publish, enrichment and Sending ports. */
async function verifyOutreachProductionJourney(): Promise<void> {
  const child = spawn(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      `const check = await import("${outreachProductionJourneyModule}"); await check.verifyOutreachProductionJourney();`,
    ],
    {
      cwd: repositoryRoot,
      detached: process.platform !== "win32",
      env: providerFreeTestEnvironment(),
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let diagnosticTail = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    diagnosticTail = (diagnosticTail + chunk).slice(-4_096);
  });
  const result = await waitForChildExit(child, dispatchTimeoutMilliseconds * 2);
  if (result === null) {
    await stopChild(child);
    console.error("Outreach production-port journey exceeded its deadline.");
  }
  const reason = childExitFailureReason(result);
  if (reason === null) return;
  if (result !== null)
    console.error(
      `Outreach production-port journey failed with exit ${String(result[0])} and signal ${String(result[1])}.`,
    );
  if (diagnosticTail !== "") console.error(diagnosticTail);
  refuseWorkflowRuntimeCheck({
    cause: null,
    check: "outreach-production-journey",
    reason,
    stage: null,
    step: null,
  });
}

export async function verifyLocalWorkflowRuntime(): Promise<void> {
  const children: ChildProcess[] = [];
  let providerFixture:
    Awaited<ReturnType<typeof openProviderReconcileFixture>> | undefined;
  try {
    // Fixtures here activate synthetic prompts and seed rows a real request
    // could pick up, so a long-lived database with Members is refused outright.
    await runWorkflowRuntimeCheck("fresh-local-state", async () => {
      try {
        await requireEmptyLocalMembers();
      } catch (caught) {
        console.error(freshLocalStateGuidance);
        throw caught;
      }
    });
    await runWorkflowRuntimeCheck("owned-ports-available", () =>
      requireAvailableLocalPorts(requiredOwnedPorts),
    );
    // Run direct database/function checks before the dev server's minute
    // triggers can claim either synthetic outbox row.
    await runWorkflowRuntimeIntegrationChild(
      "scoped-sending",
      integrationModuleArguments(
        "./apps/workflows/testkit/verify-scoped-sending-local.ts",
        "verifyScopedSendingLocally",
      ),
      { timeoutMilliseconds: scopedSendingIntegrationTimeoutMilliseconds },
    );
    await verifyCompanyBrainRetryDispatch();
    await verifyRoleBrainGeneration();
    await verifyRoleBrainDiff();
    await verifyRoleTargetRanking();
    await verifyContextBrainBuild();
    // Both servers listen on port 3001 and only this one opens the connector's gate, so it runs and
    // stops before the main workflows server starts.
    await verifySimulatedAssistant();
    await verifyEnrichment();
    await verifyEnrollmentControl();
    await verifySendingWebhook();
    await verifyOutreachProductionJourney();
    // After verifyEnrichment for the same reason as verifySourcingRun below:
    // its tool admissions write the crust_token_rate_gate singleton, which it
    // removes again in its own teardown.
    await verifySourcingChat();
    // Last: it creates, then fully removes, the same shared global Crust
    // provider_connections row and crust_token_rate_gate singleton (the Exa
    // row and exa_rate_gate singleton are removed by the testkit lanes that
    // create them)
    // verifyEnrichment's own exclusivity proof and provider-reconcile-
    // preflight each require to be absent when they start. Running after
    // both also keeps verifyEnrichment's fixed-clock discovery-timing
    // assertions first in line, unaffected by the wall-clock time this
    // check's own worker attempt spends.
    await verifySourcingRun();
    // After verifySourcingRun, which also removes the shared Exa connection and gate row: this check
    // creates and removes the same two.
    await verifyAutonomousSourcingPersonaCycle();
    // After the persona round check, which removes the same shared Exa connection and gate row.
    await verifyAutonomousSourcingAutoStart();
    const reconcileFixture = await runWorkflowRuntimeCheck(
      "provider-reconcile-preflight",
      openProviderReconcileFixture,
    );
    providerFixture = reconcileFixture;
    const workflows = startPnpm(["--filter", "@provena/workflows", "start"]);
    children.push(workflows);
    await runWorkflowRuntimeCheck("workflows-server-ready", async () => {
      await waitForJson(
        "http://127.0.0.1:3001/api/health",
        (body, response) =>
          response.status === 200 &&
          Object.keys(body).length === 1 &&
          body.status === "ok" &&
          response.headers.get("cache-control") === "no-store",
        workflows,
      );
      await waitForJson(
        "http://127.0.0.1:3001/api/ready",
        (body, response) => response.status === 200 && body.status === "ready",
        workflows,
        { headers: { Authorization: "Bearer fake-local-only" } },
      );
      await waitForJson(
        "http://127.0.0.1:3001/api/inngest",
        (body, response) =>
          response.status === 200 &&
          body.function_count === workflowRuntimeFunctionCount &&
          body.mode === "dev",
        workflows,
        { headers: { Accept: "application/json" } },
      );
    });

    const devServer = startPnpm(["dev:inngest"]);
    children.push(devServer);
    await runWorkflowRuntimeCheck("inngest-dev-server-ready", () =>
      waitForHttp("http://127.0.0.1:8288", devServer),
    );
    await runWorkflowRuntimeCheck(
      "function-registry",
      verifyRegisteredFunctions,
    );
    await runWorkflowRuntimeCheck("infrastructure-canary", async () =>
      verifyCanaryRun(await invokeFunction("infrastructure-canary")),
    );
    await runWorkflowRuntimeCheck("outbox-dispatch", verifyOutboxDispatch);
    await runWorkflowRuntimeCheck("provider-reconcile", () =>
      reconcileFixture.verify(),
    );
  } finally {
    let quiescent = false;
    try {
      for (const child of children.reverse()) await stopChild(child);
      // pnpm can exit before Docker-backed descendants finish releasing their
      // listeners. Keep proving quiescence, but allow that bounded handoff.
      await runWorkflowRuntimeCheck("owned-ports-released", () =>
        waitForAvailableLocalPorts(
          requiredOwnedPorts,
          portReleaseTimeoutMilliseconds,
        ),
      );
      quiescent = true;
    } finally {
      const reconcileFixture = providerFixture;
      if (reconcileFixture !== undefined)
        await runWorkflowRuntimeCheck("provider-reconcile-cleanup", () =>
          reconcileFixture.dispose(quiescent),
        );
    }
  }
}

export async function runLocalWorkflowRuntimeCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm test:integration");
    return 2;
  }
  try {
    await verifyLocalWorkflowRuntime();
    console.log("Local workflow runtime smoke test passed.");
    return 0;
  } catch {
    console.error(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalWorkflowRuntimeCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
