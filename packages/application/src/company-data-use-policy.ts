import {
  normalizeCompanyDataUsePolicyInput,
  type CompanyDataUsePolicyValidationCode,
  type DataUseBasisCode,
  type TrainingUse,
} from "@provena/domain";

/**
 * A Company's data-use (training) policy as the Company page reads and records
 * it. The history is append-only and the newest row is the current policy.
 * Absence of any row is the same as `unknown`, and `unknown` is not allowed:
 * only a Member-recorded `allowed` permits training use.
 */

export type CompanyDataUsePolicyActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type CompanyDataUsePolicyEntry = Readonly<{
  basisCode: DataUseBasisCode;
  documentReference: string | null;
  effectiveFrom: Date;
  note: string | null;
  policyId: string;
  recordedAt: Date;
  recordedByDisplayName: string;
  recordedByMemberId: string;
  trainingUse: TrainingUse;
}>;

export type CompanyDataUsePolicySnapshot = Readonly<{
  /** The Company's `lock_version`, to be sent back as the expected version. */
  companyLockVersion: string;
  currentPolicyId: string | null;
  /** Newest first. */
  policies: readonly CompanyDataUsePolicyEntry[];
}>;

export type CompanyDataUsePolicyLoadResult =
  | Readonly<{ outcome: "loaded"; snapshot: CompanyDataUsePolicySnapshot }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type RecordCompanyDataUsePolicyPortCommand = CompanyDataUsePolicyActor &
  Readonly<{
    basisCode: DataUseBasisCode;
    companyId: string;
    correlationId: string;
    documentReference: string | null;
    effectiveFrom: Date;
    expectedLockVersion: string;
    idempotencyKey: string;
    note: string | null;
    trainingUse: TrainingUse;
  }>;

export type CompanyDataUsePolicyRecordResult =
  | Readonly<{
      lockVersion: string;
      outcome: "recorded";
      policyId: string;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "company_inactive"
        | "idempotency_conflict"
        | "invalid_request"
        | "lock_conflict"
        | "not_found";
    }>;

export interface CompanyDataUsePolicyPort {
  readonly loadCompanyDataUsePolicies: (
    actor: CompanyDataUsePolicyActor,
    companyId: string,
  ) => Promise<CompanyDataUsePolicyLoadResult>;
  readonly recordCompanyDataUsePolicy: (
    command: RecordCompanyDataUsePolicyPortCommand,
  ) => Promise<CompanyDataUsePolicyRecordResult>;
}

export type RecordCompanyDataUsePolicyCommand = CompanyDataUsePolicyActor &
  Readonly<{
    basisCode: unknown;
    companyId: string;
    correlationId: string;
    documentReference: unknown;
    effectiveFrom: unknown;
    expectedLockVersion: string;
    idempotencyKey: string;
    note: unknown;
    now: Date;
    trainingUse: unknown;
  }>;

export type RecordCompanyDataUsePolicyResult =
  | CompanyDataUsePolicyRecordResult
  | Readonly<{
      code: CompanyDataUsePolicyValidationCode;
      outcome: "invalid_input";
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const lockVersionPattern = /^(0|[1-9]\d{0,17})$/u;

export async function loadCompanyDataUsePolicies(
  port: CompanyDataUsePolicyPort,
  actor: CompanyDataUsePolicyActor,
  companyId: string,
): Promise<CompanyDataUsePolicyLoadResult> {
  if (!uuidPattern.test(companyId)) {
    return Object.freeze({ outcome: "not_found" });
  }
  return port.loadCompanyDataUsePolicies(actor, companyId);
}

/**
 * Validate a Member's policy and record it. The database refuses an inactive
 * Member or Company, a stale Company `lock_version` and a replayed key that
 * carries a different request; this only keeps malformed input from reaching
 * it.
 */
export async function recordCompanyDataUsePolicy(
  port: CompanyDataUsePolicyPort,
  command: RecordCompanyDataUsePolicyCommand,
): Promise<RecordCompanyDataUsePolicyResult> {
  if (
    !uuidPattern.test(command.companyId) ||
    !uuidPattern.test(command.idempotencyKey) ||
    !uuidPattern.test(command.correlationId) ||
    !lockVersionPattern.test(command.expectedLockVersion)
  ) {
    return Object.freeze({ outcome: "invalid_request" });
  }
  const policy = normalizeCompanyDataUsePolicyInput(command, command.now);
  if (!policy.ok) {
    return Object.freeze({ code: policy.code, outcome: "invalid_input" });
  }
  return port.recordCompanyDataUsePolicy({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    basisCode: policy.value.basisCode,
    companyId: command.companyId,
    correlationId: command.correlationId,
    documentReference: policy.value.documentReference,
    effectiveFrom: policy.value.effectiveFrom,
    expectedLockVersion: command.expectedLockVersion,
    idempotencyKey: command.idempotencyKey,
    note: policy.value.note,
    trainingUse: policy.value.trainingUse,
  });
}
