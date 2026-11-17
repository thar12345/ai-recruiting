import {
  clientConnectedInboxDailySendCap,
  deriveEffectSubject,
  identityDiffers,
  identityHash,
  projectInboxObservation,
  provenaEffectSubjectNamespace,
  type ProviderEffectFingerprint,
  type ProviderEffectIdentity,
  type ProviderReconciliationOutcome,
} from "@provena/domain";

import type { OperatorAlertPort } from "./operator-alerts.ts";
import type {
  ProviderCallContext,
  ProviderCallOutcome,
} from "./outreach-ports.ts";
import {
  executeProviderEffect,
  providerEffectFollowUp,
  raiseProviderEffectAlert,
  type ExecuteProviderEffectResult,
  type ProviderIdempotencyPort,
} from "./provider-effects.ts";
import type {
  MailboxObservation,
  SendingInfrastructureCallFailure,
  SendingInfrastructureCallName,
  SendingInfrastructurePort,
  WarmupAnalytics,
} from "./sending-infrastructure-port.ts";
import {
  isValidSyncBatchQuery,
  type ConnectionProbe,
  type InboxWarmupWrite,
  type SendingSyncStore,
  type SyncMailboxCandidate,
} from "./sending-sync-store.ts";
import {
  providerEffectTelemetry,
  sendingSyncObservationTelemetry,
  sendingSyncRunTelemetry,
  type TelemetryRecord,
} from "./telemetry.ts";

/**
 * One pass of the provider reconciliation: probe the provider, observe every
 * live mailbox by its address, store what was seen, and bring a mailbox the
 * provider has finished setting up into Provena's configuration exactly once.
 *
 * The run keys on the address rather than a provider mapping so a hand-placed
 * order is observed the same way as an ordered one. Missing provisioned
 * mailboxes retain their last observation; a missing client mailbox loses
 * readiness so a removed connection cannot keep sending. Configuration,
 * legacy ramp alignment and identity
 * carry go through the durable effect executor, so a lost response is
 * reconciled before the same configuration can be attempted again.
 */

export type SendingSyncTelemetryEventName =
  | "sending_sync_completed"
  | "sending_sync_effect"
  | "sending_sync_observation"
  | "sending_sync_probe"
  | "sending_sync_read_failed";

/**
 * Where the run's projections go. Every record is counts, control tokens,
 * identifiers, and instants; an address, a name, a title, or a key never
 * reaches this port because nothing here builds a record from one.
 */
export interface SendingSyncTelemetryPort {
  readonly record: (
    name: SendingSyncTelemetryEventName,
    fields: TelemetryRecord,
  ) => void;
}

export type SyncSendingInfrastructurePorts = Readonly<{
  /** Scoped acceptance observes an already prepared mailbox; it cannot order, configure or change its identity. */
  observeOnly?: boolean;
  alerts: OperatorAlertPort;
  idempotency: ProviderIdempotencyPort;
  /** Null when no credential is configured; the run then touches nothing. */
  provider: SendingInfrastructurePort | null;
  store: SendingSyncStore;
  telemetry: SendingSyncTelemetryPort;
}>;

export type SyncSendingInfrastructureCommand = Readonly<{
  /** Mailboxes observed per run, at most `maximumSyncBatchSize`. */
  batchSize: number;
  correlationId: string;
  /** Wall time after which the run stops between mailboxes and returns. */
  deadlineMs: number;
  now: () => Date;
  /** Sleeps between polls of the warm-up job; injected so tests need not. */
  wait: (milliseconds: number) => Promise<void>;
}>;

export type SendingSyncCounts = Readonly<{
  /** Effects whose outcome an operator must settle. */
  ambiguous: number;
  configured: number;
  /** Reads and effects that failed definitely; the next run tries again. */
  failed: number;
  identityPatched: number;
  listed: number;
  observed: number;
  probed: number;
  /** Provisioned candidates the provider did not report; their rows were left alone. */
  skipped: number;
}>;

export const mailboxConfigureEffectName = "instantly_mailbox_configure";
export const mailboxIdentityEffectName = "instantly_mailbox_identity";
const mailboxSendingLimitsEffectName =
  "instantly_mailbox_align_sending_limits_v1";
const mailboxResourceType = "email_account";
/**
 * The name under which the identity carry derives its subject. Part of every
 * stored effect key, so it is fixed the way the namespace is.
 */
const mailboxIdentitySubjectName = "mailbox-identity";
/**
 * The connection the port calls run under. The sync holds one global
 * connection per provider and the store keys it by provider, so the context
 * carries the same fixed token the internal route uses.
 */
const providerConnectionId = "instantly-workspace";
const providerCallDeadlineMs = 30_000;
const effectLeaseSeconds = 300;
const warmupJobPollAttempts = 5;
const warmupJobPollIntervalMs = 2_000;
const readChunkSize = 100;
const labelPattern = /^[a-z][a-z0-9_]{0,63}$/u;

type Counts = { -readonly [K in keyof SendingSyncCounts]: number };

type Run = Readonly<{
  command: SyncSendingInfrastructureCommand;
  counts: Counts;
  ports: SyncSendingInfrastructurePorts;
  provider: SendingInfrastructurePort;
  startedAt: Date;
}>;

type ProbeDecision = Readonly<{ probe: ConnectionProbe; stop: boolean }>;

function normalizeAddress(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * The code stored on the connection row for a failed call. The adapter's
 * codes are labels already; anything else falls back to the error class so
 * the row never carries provider prose.
 */
function connectionErrorCode(
  failure: SendingInfrastructureCallFailure,
): string {
  const code =
    failure.outcome === "rejected" ? failure.errorCode : failure.reasonCode;
  if (labelPattern.test(code)) return code;
  return failure.outcome === "rejected"
    ? failure.kind
    : "provider_call_ambiguous";
}

export function projectSendingConnectionProbe(
  outcome: Awaited<ReturnType<SendingInfrastructurePort["probe"]>>,
): ProbeDecision {
  if (outcome.outcome === "accepted") {
    return { probe: { errorCode: null, status: "connected" }, stop: false };
  }
  // A rate limit or a transient error is the provider being slow, not the
  // credential being wrong: the run continues and the reads decide for
  // themselves. Everything else — a refused key, an undecidable answer — is a
  // disconnection until the next probe says otherwise.
  if (outcome.outcome === "rejected" && outcome.retryable) {
    return {
      probe: { errorCode: connectionErrorCode(outcome), status: "degraded" },
      stop: false,
    };
  }
  return {
    probe: { errorCode: connectionErrorCode(outcome), status: "disconnected" },
    stop: true,
  };
}

function readContext(
  command: SyncSendingInfrastructureCommand,
  call: SendingInfrastructureCallName,
): ProviderCallContext {
  const key = `sending-sync:${command.correlationId}:${call}`;
  return Object.freeze({
    correlationId: command.correlationId,
    deadline: new Date(command.now().getTime() + providerCallDeadlineMs),
    idempotencyKey: key,
    providerConnectionId,
    reconciliationTag: key,
  });
}

function effectContext(
  command: SyncSendingInfrastructureCommand,
  identity: ProviderEffectIdentity,
): ProviderCallContext {
  return Object.freeze({
    correlationId: command.correlationId,
    deadline: new Date(command.now().getTime() + providerCallDeadlineMs),
    idempotencyKey: identity.idempotencyKey,
    providerConnectionId,
    reconciliationTag: identity.reconciliationTag,
  });
}

function readFailureTelemetry(
  call: SendingInfrastructureCallName,
  failure: SendingInfrastructureCallFailure,
  mailboxCount: number,
): TelemetryRecord {
  return Object.freeze({
    call,
    error_code: connectionErrorCode(failure),
    error_kind: failure.outcome === "rejected" ? failure.kind : null,
    mailbox_count: mailboxCount,
    outcome: failure.outcome,
  });
}

function indeterminate(
  failure: SendingInfrastructureCallFailure,
): ProviderReconciliationOutcome {
  return Object.freeze({
    reasonCode: connectionErrorCode(failure),
    state: "indeterminate",
  });
}

/**
 * Read one mailbox back from the provider after an effect whose outcome was
 * lost. Null means the provider reports no such account.
 */
async function readBack(
  run: Run,
  candidate: SyncMailboxCandidate,
  identity: ProviderEffectIdentity,
): Promise<
  | Readonly<{ mailbox: MailboxObservation | null; ok: true }>
  | Readonly<{ failure: SendingInfrastructureCallFailure; ok: false }>
> {
  const read = await run.provider.readMailboxes(
    { emails: [candidate.email] },
    effectContext(run.command, identity),
  );
  if (read.outcome !== "accepted") {
    return { failure: read, ok: false };
  }
  const wanted = normalizeAddress(candidate.email);
  return {
    mailbox:
      read.value.find(({ email }) => normalizeAddress(email) === wanted) ??
      null,
    ok: true,
  };
}

/**
 * Configure a mailbox the provider has finished setting up. Client connections
 * receive only the shared sending cap and disabled slow ramp. Provisioned
 * mailboxes also receive the stored names and verified warm-up enablement. The
 * sequence is one effect because a mailbox that has half of it is not sent
 * from. No signature is written: Provena composes the closing into the message,
 * so the provider's account signature stays as it starts.
 */
async function performConfigure(
  run: Run,
  candidate: SyncMailboxCandidate,
  identity: ProviderEffectIdentity,
): Promise<ProviderCallOutcome> {
  const context = effectContext(run.command, identity);
  const configured = await run.provider.configureMailbox(
    {
      email: candidate.email,
      ...(candidate.origin === "provisioned"
        ? { firstName: candidate.firstName, lastName: candidate.lastName }
        : {}),
      slowRamp: false,
      dailyLimit:
        candidate.origin === "client_connected"
          ? clientConnectedInboxDailySendCap
          : 150,
    },
    context,
  );
  if (configured.outcome !== "accepted") return configured;

  if (candidate.origin === "client_connected") {
    return Object.freeze({ externalId: candidate.email, outcome: "accepted" });
  }

  const enabled = await run.provider.enableWarmup(
    { emails: [candidate.email] },
    context,
  );
  if (enabled.outcome !== "accepted") return enabled;

  for (let attempt = 1; attempt <= warmupJobPollAttempts; attempt += 1) {
    const job = await run.provider.readBackgroundJob(
      { jobId: enabled.value.jobId },
      context,
    );
    if (job.outcome !== "accepted") return job;
    if (job.value.status === "succeeded") {
      return Object.freeze({
        externalId: candidate.email,
        outcome: "accepted",
      });
    }
    if (job.value.status === "failed" || job.value.status === "cancelled") {
      return Object.freeze({
        errorCode: "warmup_enable_failed",
        kind: "permanent",
        outcome: "rejected",
        retryable: false,
      });
    }
    if (attempt < warmupJobPollAttempts) {
      await run.command.wait(warmupJobPollIntervalMs);
    }
  }
  // The job is still running after the polling budget. The configuration is
  // applied and warm-up may or may not be; only a person can say.
  return Object.freeze({
    outcome: "ambiguous",
    reasonCode: "warmup_enable_pending",
  });
}

async function reconcileConfigure(
  run: Run,
  candidate: SyncMailboxCandidate,
  identity: ProviderEffectIdentity,
): Promise<ProviderReconciliationOutcome> {
  const result = await readBack(run, candidate, identity);
  if (!result.ok) return indeterminate(result.failure);
  const observedAt = run.command.now();
  if (
    result.mailbox === null ||
    result.mailbox.slowRampEnabled !== false ||
    result.mailbox.dailyLimit !==
      (candidate.origin === "client_connected"
        ? clientConnectedInboxDailySendCap
        : 150) ||
    (candidate.origin === "provisioned" &&
      identityDiffers(candidate, result.mailbox))
  ) {
    return Object.freeze({ observedAt, state: "absent" });
  }
  if (
    candidate.origin === "client_connected" ||
    result.mailbox.warmupStatus === "active"
  ) {
    return Object.freeze({
      externalId: candidate.email,
      observedAt,
      state: "confirmed",
    });
  }
  return Object.freeze({
    reasonCode: "warmup_enable_pending",
    state: "indeterminate",
  });
}

async function performIdentity(
  run: Run,
  candidate: SyncMailboxCandidate,
  identity: ProviderEffectIdentity,
): Promise<ProviderCallOutcome> {
  const configured = await run.provider.configureMailbox(
    {
      email: candidate.email,
      firstName: candidate.firstName,
      lastName: candidate.lastName,
    },
    effectContext(run.command, identity),
  );
  if (configured.outcome !== "accepted") return configured;
  return Object.freeze({ externalId: candidate.email, outcome: "accepted" });
}

async function reconcileIdentity(
  run: Run,
  candidate: SyncMailboxCandidate,
  identity: ProviderEffectIdentity,
): Promise<ProviderReconciliationOutcome> {
  const result = await readBack(run, candidate, identity);
  if (!result.ok) return indeterminate(result.failure);
  const observedAt = run.command.now();
  if (result.mailbox === null || identityDiffers(candidate, result.mailbox)) {
    return Object.freeze({ observedAt, state: "absent" });
  }
  return Object.freeze({
    externalId: candidate.email,
    observedAt,
    state: "confirmed",
  });
}

function alertReason(result: ExecuteProviderEffectResult): string {
  switch (result.outcome) {
    case "ambiguous":
      return result.reasonCode;
    case "blocked":
      return result.reason;
    case "failed":
      return result.errorCode;
    case "accepted":
    case "confirmed":
    case "in_flight":
    case "reconciled_absent":
      return result.outcome;
  }
}

/**
 * Run one effect and turn its result into a count. `done` and `replayed` are
 * the results under which the effect has happened, the latter without a
 * provider call this run; an ambiguous or blocked effect is an operator's,
 * and everything else waits for the next run.
 */
async function runEffect(
  run: Run,
  fingerprint: ProviderEffectFingerprint,
  candidate: SyncMailboxCandidate,
  perform: (identity: ProviderEffectIdentity) => Promise<ProviderCallOutcome>,
  reconcile: (
    identity: ProviderEffectIdentity,
  ) => Promise<ProviderReconciliationOutcome>,
): Promise<"done" | "not_done" | "replayed"> {
  const result = await executeProviderEffect(
    { idempotency: run.ports.idempotency },
    { fingerprint, perform, reconcile, resourceType: mailboxResourceType },
    { leaseSeconds: effectLeaseSeconds, now: run.command.now() },
  );
  // A mailbox effect's external id is the address itself, so the shared
  // projection's resource id is withheld and the mailbox is named by its row.
  run.ports.telemetry.record(
    "sending_sync_effect",
    Object.freeze({
      ...providerEffectTelemetry(fingerprint, result),
      external_resource_id: null,
      sending_inbox_id: candidate.sendingInboxId,
    }),
  );

  if (result.outcome === "accepted" || result.outcome === "confirmed") {
    return result.replayed ? "replayed" : "done";
  }
  const followUp = providerEffectFollowUp(result);
  if (followUp === "alert_operator") {
    await raiseProviderEffectAlert(
      { alerts: run.ports.alerts },
      {
        effectName: fingerprint.effectName,
        reasonCode: alertReason(result),
        subjectId: fingerprint.subjectId,
        subjectType: "sending_inbox",
      },
    );
  }
  if (result.outcome === "ambiguous" || result.outcome === "blocked") {
    run.counts.ambiguous += 1;
  } else {
    run.counts.failed += 1;
  }
  return "not_done";
}

async function configureOnce(
  run: Run,
  candidate: SyncMailboxCandidate,
): Promise<void> {
  const done = await runEffect(
    run,
    {
      effectName: mailboxConfigureEffectName,
      provider: "instantly",
      subjectId: candidate.sendingInboxId,
    },
    candidate,
    (identity) => performConfigure(run, candidate, identity),
    (identity) => reconcileConfigure(run, candidate, identity),
  );
  if (done === "not_done") return;
  // A replayed completion is a configuration whose provisioning record was
  // lost after the provider accepted it; recording it is idempotent.
  await run.ports.store.recordProvisioned({
    externalId: candidate.email,
    sendingInboxId: candidate.sendingInboxId,
  });
  run.counts.configured += 1;
}

async function carryIdentity(
  run: Run,
  candidate: SyncMailboxCandidate,
): Promise<void> {
  const done = await runEffect(
    run,
    {
      effectName: mailboxIdentityEffectName,
      provider: "instantly",
      subjectId: deriveEffectSubject(provenaEffectSubjectNamespace, [
        mailboxIdentitySubjectName,
        candidate.sendingInboxId,
        identityHash(candidate),
      ]),
    },
    candidate,
    (identity) => performIdentity(run, candidate, identity),
    (identity) => reconcileIdentity(run, candidate, identity),
  );
  if (done === "done") run.counts.identityPatched += 1;
}

async function alignProviderSendingLimits(
  run: Run,
  candidate: SyncMailboxCandidate,
): Promise<void> {
  const done = await runEffect(
    run,
    {
      effectName: mailboxSendingLimitsEffectName,
      provider: "instantly",
      subjectId: candidate.sendingInboxId,
    },
    candidate,
    async (identity) => {
      const configured = await run.provider.configureMailbox(
        {
          email: candidate.email,
          slowRamp: false,
          dailyLimit:
            candidate.origin === "client_connected"
              ? clientConnectedInboxDailySendCap
              : 150,
        },
        effectContext(run.command, identity),
      );
      return configured.outcome === "accepted"
        ? { externalId: candidate.email, outcome: "accepted" }
        : configured;
    },
    async (identity) => {
      const result = await readBack(run, candidate, identity);
      if (!result.ok) return indeterminate(result.failure);
      if (
        result.mailbox?.slowRampEnabled == null ||
        result.mailbox.dailyLimit == null
      ) {
        return {
          state: "indeterminate",
          reasonCode: "mailbox_sending_limits_unobserved",
        };
      }
      const observedAt = run.command.now();
      return result.mailbox.slowRampEnabled ||
        result.mailbox.dailyLimit !==
          (candidate.origin === "client_connected"
            ? clientConnectedInboxDailySendCap
            : 150)
        ? { observedAt, state: "absent" }
        : { externalId: candidate.email, observedAt, state: "confirmed" };
    },
  );
  if (done === "done") run.counts.configured += 1;
}

async function observeCandidate(
  run: Run,
  candidate: SyncMailboxCandidate,
  observation: MailboxObservation | null,
  analytics: WarmupAnalytics | null,
): Promise<void> {
  const write: InboxWarmupWrite | null = projectInboxObservation({
    analytics,
    candidate,
    now: run.command.now(),
    observation,
  });
  if (write === null) {
    run.counts.skipped += 1;
    return;
  }

  if (observation !== null)
    await run.ports.store.recordIdentityObservation({
      sendingInboxId: candidate.sendingInboxId,
      identityRevision: candidate.identityRevision,
      providerMappingId: candidate.providerMappingId,
      email: observation.email,
      firstName: observation.firstName,
      lastName: observation.lastName,
      observedAt: run.command.now(),
    });
  const result = await run.ports.store.recordObservation(write);
  run.counts.observed += 1;
  run.ports.telemetry.record(
    "sending_sync_observation",
    sendingSyncObservationTelemetry(write, result),
  );

  if (run.ports.observeOnly || observation === null) return;
  if (candidate.providerMappingId === null && !observation.setupPending) {
    // Configuration changes provider state after this observation. Only the
    // next read can verify limits and, for provisioned mailboxes, identity.
    await configureOnce(run, candidate);
  } else {
    // Align existing accounts with the canonical provider capacity and avoid a
    // second, lower ramp after the policy starts at its full daily allowance.
    if (
      !observation.setupPending &&
      ((candidate.origin === "client_connected"
        ? observation.slowRampEnabled !== false
        : observation.slowRampEnabled === true) ||
        observation.dailyLimit !==
          (candidate.origin === "client_connected"
            ? clientConnectedInboxDailySendCap
            : 150))
    ) {
      await alignProviderSendingLimits(run, candidate);
    }
    if (
      candidate.origin === "provisioned" &&
      !candidate.hasSent &&
      identityDiffers(candidate, observation)
    ) {
      await carryIdentity(run, candidate);
    }
  }
}

function deadlineExhausted(run: Run): boolean {
  return (
    run.command.now().getTime() - run.startedAt.getTime() >=
    run.command.deadlineMs
  );
}

/**
 * Read one chunk of mailboxes and their analytics. Returns null when either
 * read failed: the chunk's rows are left untouched and the run moves on, or
 * stops when the provider refused the credential.
 */
async function readChunk(
  run: Run,
  chunk: readonly SyncMailboxCandidate[],
): Promise<
  | Readonly<{
      analytics: readonly WarmupAnalytics[];
      mailboxes: readonly MailboxObservation[];
      ok: true;
    }>
  | Readonly<{ ok: false; unauthorized: boolean }>
> {
  const emails = chunk.map(({ email }) => email);
  const mailboxes = await run.provider.readMailboxes(
    { emails },
    readContext(run.command, "read_mailboxes"),
  );
  if (mailboxes.outcome !== "accepted") {
    run.ports.telemetry.record(
      "sending_sync_read_failed",
      readFailureTelemetry("read_mailboxes", mailboxes, chunk.length),
    );
    return {
      ok: false,
      unauthorized:
        mailboxes.outcome === "rejected" && mailboxes.kind === "unauthorized",
    };
  }
  const observedEmails = new Set(
    mailboxes.value.map((mailbox) => normalizeAddress(mailbox.email)),
  );
  const availableEmails = chunk
    .filter(
      (candidate) =>
        candidate.origin === "provisioned" &&
        observedEmails.has(normalizeAddress(candidate.email)),
    )
    .map((candidate) => candidate.email);
  if (availableEmails.length === 0) {
    return { analytics: [], mailboxes: mailboxes.value, ok: true };
  }
  const analytics = await run.provider.readWarmupAnalytics(
    { emails: availableEmails },
    readContext(run.command, "read_warmup_analytics"),
  );
  if (analytics.outcome !== "accepted") {
    run.ports.telemetry.record(
      "sending_sync_read_failed",
      readFailureTelemetry("read_warmup_analytics", analytics, chunk.length),
    );
    return {
      ok: false,
      unauthorized:
        analytics.outcome === "rejected" && analytics.kind === "unauthorized",
    };
  }
  return { analytics: analytics.value, mailboxes: mailboxes.value, ok: true };
}

async function observeChunk(
  run: Run,
  chunk: readonly SyncMailboxCandidate[],
): Promise<"continue" | "stop"> {
  const read = await readChunk(run, chunk);
  if (!read.ok) {
    run.counts.failed += chunk.length;
    if (read.unauthorized) {
      await run.ports.store.recordConnectionProbe({
        errorCode: "unauthorized",
        provider: "instantly",
        status: "disconnected",
      });
      return "stop";
    }
    return "continue";
  }

  const mailboxes = new Map(
    read.mailboxes.map((mailbox) => [normalizeAddress(mailbox.email), mailbox]),
  );
  const analytics = new Map(
    read.analytics.map((row) => [normalizeAddress(row.email), row]),
  );
  for (const candidate of chunk) {
    if (deadlineExhausted(run)) return "stop";
    const address = normalizeAddress(candidate.email);
    await observeCandidate(
      run,
      candidate,
      mailboxes.get(address) ?? null,
      analytics.get(address) ?? null,
    );
  }
  return "continue";
}

function finish(run: Run): SendingSyncCounts {
  const counts: SendingSyncCounts = Object.freeze({ ...run.counts });
  run.ports.telemetry.record(
    "sending_sync_completed",
    sendingSyncRunTelemetry(run.command.correlationId, counts),
  );
  return counts;
}

export async function syncSendingInfrastructure(
  ports: SyncSendingInfrastructurePorts,
  command: SyncSendingInfrastructureCommand,
): Promise<SendingSyncCounts> {
  if (!isValidSyncBatchQuery({ limit: command.batchSize })) {
    throw new RangeError("sending sync batch size is out of range");
  }
  const counts: Counts = {
    ambiguous: 0,
    configured: 0,
    failed: 0,
    identityPatched: 0,
    listed: 0,
    observed: 0,
    probed: 0,
    skipped: 0,
  };

  if (ports.provider === null) {
    const probe: ConnectionProbe = {
      errorCode: "provider_not_configured",
      status: "disconnected",
    };
    await ports.store.recordConnectionProbe({
      ...probe,
      provider: "instantly",
    });
    ports.telemetry.record("sending_sync_probe", Object.freeze({ ...probe }));
    ports.telemetry.record(
      "sending_sync_completed",
      sendingSyncRunTelemetry(command.correlationId, counts),
    );
    return Object.freeze({ ...counts });
  }

  const run: Run = {
    command,
    counts,
    ports,
    provider: ports.provider,
    startedAt: command.now(),
  };

  const probed = await run.provider.probe(readContext(command, "probe"));
  counts.probed += 1;
  const decision = projectSendingConnectionProbe(probed);
  await ports.store.recordConnectionProbe({
    ...decision.probe,
    provider: "instantly",
  });
  ports.telemetry.record(
    "sending_sync_probe",
    Object.freeze({ ...decision.probe }),
  );
  if (decision.stop) return finish(run);

  const candidates = await ports.store.listMailboxesForSync({
    limit: command.batchSize,
  });
  counts.listed = candidates.length;

  for (let offset = 0; offset < candidates.length; offset += readChunkSize) {
    if (deadlineExhausted(run)) break;
    const chunk = candidates.slice(offset, offset + readChunkSize);
    // A warm-up analytics outage must not block health observations for client
    // mailboxes, which do not participate in warm-up.
    const clientMailboxes = chunk.filter(
      ({ origin }) => origin === "client_connected",
    );
    const provisionedMailboxes = chunk.filter(
      ({ origin }) => origin === "provisioned",
    );
    if (
      clientMailboxes.length > 0 &&
      (await observeChunk(run, clientMailboxes)) === "stop"
    )
      break;
    if (
      provisionedMailboxes.length > 0 &&
      (await observeChunk(run, provisionedMailboxes)) === "stop"
    )
      break;
  }
  return finish(run);
}
