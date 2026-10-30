import { normalizeRoleCompanySelection } from "@provena/domain";

export type CreateCompanyCommand = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
  name: unknown;
  primaryDomain: unknown;
  trainingUse: unknown;
  idempotencyKey: string;
  correlationId: string;
}>;
export type CreateCompanyPortCommand = Omit<
  CreateCompanyCommand,
  "name" | "primaryDomain" | "trainingUse"
> &
  Readonly<{
    name: string;
    primaryDomain: string | null;
    trainingUse: "allowed" | "denied";
  }>;
export type CreateCompanyResult =
  | Readonly<{
      outcome: "created" | "replayed";
      companyId: string;
      companySlug: string;
      jobId: string;
      outboxEventId: string;
      replayed: boolean;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "company_already_exists"
        | "company_inactive"
        | "idempotency_conflict"
        | "invalid_request";
    }>;
export interface CompanyCreationPort {
  readonly createCompany: (
    command: CreateCompanyPortCommand,
  ) => Promise<CreateCompanyResult>;
}
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export async function createCompany(
  port: CompanyCreationPort,
  command: CreateCompanyCommand,
): Promise<CreateCompanyResult> {
  const identity = normalizeRoleCompanySelection({
    kind: "new",
    name: command.name,
    primaryDomain: command.primaryDomain,
    trainingUse: command.trainingUse,
  });
  if (
    !identity.ok ||
    identity.value.kind !== "new" ||
    ![
      command.actorMemberId,
      command.actorAuthUserId,
      command.idempotencyKey,
      command.correlationId,
    ].every((value) => uuidPattern.test(value))
  )
    return Object.freeze({ outcome: "invalid_request" });
  return port.createCompany({
    ...command,
    name: identity.value.name,
    primaryDomain: identity.value.primaryDomain,
    trainingUse: identity.value.trainingUse,
  });
}
