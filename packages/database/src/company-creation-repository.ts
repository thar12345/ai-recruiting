import type {
  CompanyCreationPort,
  CreateCompanyResult,
  CreateCompanyPortCommand,
} from "@provena/application";

export type CompanyCreationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const keys = [
  "companyId",
  "companySlug",
  "jobId",
  "outboxEventId",
  "outcome",
  "replayed",
].sort();
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function mapResult(value: unknown): CreateCompanyResult {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid Company creation result.");
  const row: unknown = value[0];
  if (!isRecord(row)) throw new Error("Invalid Company creation result.");
  const r = row;
  if (Object.keys(r).sort().join() !== keys.join())
    throw new Error("Invalid Company creation result.");
  if (r.outcome === "created" || r.outcome === "replayed") {
    if (
      typeof r.companyId !== "string" ||
      !uuidPattern.test(r.companyId) ||
      typeof r.jobId !== "string" ||
      !uuidPattern.test(r.jobId) ||
      typeof r.outboxEventId !== "string" ||
      !uuidPattern.test(r.outboxEventId) ||
      typeof r.companySlug !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(r.companySlug) ||
      r.companySlug.length > 200 ||
      r.replayed !== (r.outcome === "replayed")
    )
      throw new Error("Invalid Company creation result.");
    return Object.freeze({
      outcome: r.outcome,
      companyId: r.companyId,
      companySlug: r.companySlug,
      jobId: r.jobId,
      outboxEventId: r.outboxEventId,
      replayed: r.replayed,
    });
  }
  if (
    r.companyId !== null ||
    r.companySlug !== null ||
    r.jobId !== null ||
    r.outboxEventId !== null ||
    r.replayed !== false
  )
    throw new Error("Invalid Company creation result.");
  switch (r.outcome) {
    case "actor_forbidden":
    case "company_already_exists":
    case "company_inactive":
    case "idempotency_conflict":
    case "invalid_request":
      return Object.freeze({ outcome: r.outcome });
    default:
      throw new Error("Invalid Company creation result.");
  }
}
export function createCompanyCreationRepository(
  execute: CompanyCreationQueryExecutor,
  createError: () => Error,
): CompanyCreationPort {
  return Object.freeze({
    createCompany: async (command: CreateCompanyPortCommand) => {
      try {
        return mapResult(
          await execute`select created.outcome, created.company_id as "companyId", created.company_slug as "companySlug", created.job_id as "jobId", created.outbox_event_id as "outboxEventId", created.replayed from private.create_company(${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid, ${command.name}::text, ${command.primaryDomain}::text, ${command.trainingUse}::text, ${command.idempotencyKey}::uuid, ${command.correlationId}::uuid) as created`,
        );
      } catch {
        throw createError();
      }
    },
  });
}
