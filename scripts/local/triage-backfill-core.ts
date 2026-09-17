import {
  acceptDueReplyHandoffs,
  replyHandoffDueForTriageBatchLimit,
  type AcceptReplyHandoffOutcome,
  type ReplyHandoffDuePort,
  type ReplyIntakeStorePort,
} from "../../packages/application/src/triage/intake.js";
import type { ReplyHandoffAcknowledgementOutcome } from "../../packages/application/src/sending/reply-handoff.js";

const localDatabasePort = 54_322;

export type TriageBackfillArguments = Readonly<{
  classifierEnabled: boolean;
  databasePort: number;
}>;

/**
 * The same guard the local concurrency verifiers use: an explicit localhost
 * port, the pinned local Supabase port unless another is allowed by name, and
 * an explicit acknowledgement that the target is disposable. The classifier
 * gate is a flag rather than an environment read so a sweep never requests
 * paid classification by inheriting a shell variable.
 */
export function parseTriageBackfillArguments(
  argv: readonly string[],
): TriageBackfillArguments {
  const portArgument = argv.find((value) =>
    value.startsWith("--database-port="),
  );
  const databasePort = Number(portArgument?.slice("--database-port=".length));
  if (
    !Number.isInteger(databasePort) ||
    databasePort < 1_024 ||
    databasePort > 65_535 ||
    (databasePort !== localDatabasePort &&
      !argv.includes("--allow-alternate-local-port")) ||
    !argv.includes("--confirm-disposable-local")
  ) {
    throw new Error(
      "Use a disposable localhost database port with --confirm-disposable-local.",
    );
  }
  return Object.freeze({
    classifierEnabled: argv.includes("--classifier-enabled"),
    databasePort,
  });
}

export function localWorkerDatabaseUrlForPort(port: number): string {
  return `postgresql://provena_worker_login:fake-local-only@127.0.0.1:${port}/postgres?sslmode=disable`;
}

export type TriageBackfillSummary = Readonly<{
  acknowledgement: Readonly<Record<ReplyHandoffAcknowledgementOutcome, number>>;
  attempted: number;
  /** Acceptances that threw and rolled back; any makes the sweep a failure. */
  failed: number;
  outcome: Readonly<Record<AcceptReplyHandoffOutcome["outcome"], number>>;
  passes: number;
}>;

/**
 * Sweeps the due list 50 rows at a time until every due handoff has been
 * attempted once. A handoff with no published generation stays due after it
 * is accepted, so the sweep remembers what it attempted and stops when a pass
 * finds nothing new; the least-recently-attempted order puts every unattempted
 * row ahead of those. A row that throws is counted as failed, stays due and
 * is not retried by this sweep; because its rollback also keeps it first in
 * the due order, a pass made only of such rows ends the sweep, which is why
 * any failure makes the command exit non-zero. It calls only Triage's due list and acceptance, never
 * Sending's backfill, so it spends none of that budget.
 */
export async function runTriageBackfill(
  ports: Readonly<{
    due: ReplyHandoffDuePort;
    newCorrelationId: () => string;
    now: () => Date;
    store: ReplyIntakeStorePort;
  }>,
  request: Readonly<{ classifierEnabled: boolean }>,
): Promise<TriageBackfillSummary> {
  const attempted = new Set<string>();
  const acknowledgement: Record<ReplyHandoffAcknowledgementOutcome, number> = {
    accepted: 0,
    already_accepted: 0,
    not_found: 0,
    stale_generation: 0,
  };
  const outcome: Record<AcceptReplyHandoffOutcome["outcome"], number> = {
    accepted: 0,
    already_accepted: 0,
    not_found: 0,
  };
  let failed = 0;
  let passes = 0;
  for (;;) {
    const pass = await acceptDueReplyHandoffs(ports, {
      classifierEnabled: request.classifierEnabled,
      excludeMessageIds: attempted,
      limit: replyHandoffDueForTriageBatchLimit,
    });
    passes += 1;
    failed += pass.failed;
    for (const messageId of pass.attemptedMessageIds) attempted.add(messageId);
    for (const key of Object.keys(
      acknowledgement,
    ) as (keyof typeof acknowledgement)[]) {
      acknowledgement[key] += pass.acknowledgement[key];
    }
    for (const key of Object.keys(outcome) as (keyof typeof outcome)[]) {
      outcome[key] += pass.outcome[key];
    }
    if (
      pass.attemptedMessageIds.length === 0 ||
      pass.scanned < replyHandoffDueForTriageBatchLimit
    ) {
      break;
    }
  }
  return Object.freeze({
    acknowledgement: Object.freeze(acknowledgement),
    attempted: attempted.size,
    failed,
    outcome: Object.freeze(outcome),
    passes,
  });
}

/** Counts only: the sweep's output names no reply, Person or Role. */
export function formatTriageBackfillSummary(
  summary: TriageBackfillSummary,
): string {
  return [
    `Triage backfill: passes=${summary.passes} attempted=${summary.attempted} failed=${summary.failed}`,
    `accept accepted=${summary.outcome.accepted} already_accepted=${summary.outcome.already_accepted} not_found=${summary.outcome.not_found}`,
    `acknowledgement accepted=${summary.acknowledgement.accepted} already_accepted=${summary.acknowledgement.already_accepted} stale_generation=${summary.acknowledgement.stale_generation} not_found=${summary.acknowledgement.not_found}`,
  ].join("\n");
}
