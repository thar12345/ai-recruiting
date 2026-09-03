export type CompanyBrainRefreshCommandResult =
  | Readonly<{
      companyBrainId: string;
      jobId: string;
      outcome: "created" | "replayed";
      outboxEventId: string;
      replayed: boolean;
    }>
  | Readonly<{
      companyBrainId: null;
      jobId: null;
      outcome:
        | "active_job_exists"
        | "actor_forbidden"
        | "conflict"
        | "idempotency_conflict"
        | "no_refreshable_sections"
        | "not_due"
        | "not_found";
      outboxEventId: null;
      replayed: false;
    }>;

export type EnqueuedCompanyBrainRefresh = Readonly<{
  companyBrainId: string;
  jobId: string;
  outboxEventId: string;
}>;

export interface CompanyBrainRefreshPort {
  readonly enqueueDueCompanyBrainRefreshes: (command: {
    batchSize: number;
    correlationId: string;
  }) => Promise<readonly EnqueuedCompanyBrainRefresh[]>;
  readonly requestCompanyBrainRefresh: (command: {
    actorAuthUserId: string;
    actorMemberId: string;
    companyId: string;
    correlationId: string;
    expectedCurrentVersionId: string;
    expectedLockVersion: number;
    expectedTerminalRefreshJobId: string | null;
    idempotencyKey: string;
  }) => Promise<CompanyBrainRefreshCommandResult>;
}

export type CompanyBrainRefreshError = Readonly<{
  code:
    | "company_brain_active_job_exists"
    | "company_brain_conflict"
    | "company_brain_idempotency_conflict"
    | "company_brain_no_refreshable_sections"
    | "company_brain_not_due"
    | "company_forbidden"
    | "company_not_found";
  kind: "conflict" | "forbidden" | "not_found";
}>;

export type RequestCompanyBrainRefreshResult =
  | Readonly<{ error: CompanyBrainRefreshError; ok: false }>
  | Readonly<{
      ok: true;
      refresh: Readonly<{
        companyBrainId: string;
        jobId: string;
        outboxEventId: string;
        replayed: boolean;
      }>;
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const errors = Object.freeze({
  active_job_exists: Object.freeze({
    code: "company_brain_active_job_exists" as const,
    kind: "conflict" as const,
  }),
  actor_forbidden: Object.freeze({
    code: "company_forbidden" as const,
    kind: "forbidden" as const,
  }),
  conflict: Object.freeze({
    code: "company_brain_conflict" as const,
    kind: "conflict" as const,
  }),
  idempotency_conflict: Object.freeze({
    code: "company_brain_idempotency_conflict" as const,
    kind: "conflict" as const,
  }),
  no_refreshable_sections: Object.freeze({
    code: "company_brain_no_refreshable_sections" as const,
    kind: "conflict" as const,
  }),
  not_due: Object.freeze({
    code: "company_brain_not_due" as const,
    kind: "conflict" as const,
  }),
  not_found: Object.freeze({
    code: "company_not_found" as const,
    kind: "not_found" as const,
  }),
});

export async function requestCompanyBrainRefresh(
  database: CompanyBrainRefreshPort,
  command: Parameters<CompanyBrainRefreshPort["requestCompanyBrainRefresh"]>[0],
): Promise<RequestCompanyBrainRefreshResult> {
  if (
    !uuidPattern.test(command.actorAuthUserId) ||
    !uuidPattern.test(command.actorMemberId) ||
    !uuidPattern.test(command.companyId) ||
    !uuidPattern.test(command.correlationId) ||
    !uuidPattern.test(command.expectedCurrentVersionId) ||
    !uuidPattern.test(command.idempotencyKey) ||
    (command.expectedTerminalRefreshJobId !== null &&
      !uuidPattern.test(command.expectedTerminalRefreshJobId)) ||
    !Number.isSafeInteger(command.expectedLockVersion) ||
    command.expectedLockVersion < 0
  ) {
    return Object.freeze({ error: errors.not_found, ok: false });
  }
  const result = await database.requestCompanyBrainRefresh(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      ok: true,
      refresh: Object.freeze({
        companyBrainId: result.companyBrainId,
        jobId: result.jobId,
        outboxEventId: result.outboxEventId,
        replayed: result.replayed,
      }),
    });
  }
  return Object.freeze({ error: errors[result.outcome], ok: false });
}

export async function enqueueDueCompanyBrainRefreshes(
  database: Pick<CompanyBrainRefreshPort, "enqueueDueCompanyBrainRefreshes">,
  command: Readonly<{ batchSize: 25; correlationId: string }>,
): Promise<Readonly<{ enqueued: readonly EnqueuedCompanyBrainRefresh[] }>> {
  if (command.batchSize !== 25 || !uuidPattern.test(command.correlationId)) {
    throw new TypeError("Invalid Company Brain refresh sweep input.");
  }
  const enqueued = await database.enqueueDueCompanyBrainRefreshes(command);
  if (enqueued.length > command.batchSize) {
    throw new Error("Company Brain refresh sweep exceeded its batch bound.");
  }
  return Object.freeze({ enqueued: Object.freeze([...enqueued]) });
}
