import {
  parseCompanyLogo,
  type CompanyLogoMediaType,
  type CompanyLogoParseErrorCode,
} from "@provena/domain";

/**
 * A Member-uploaded Company logo. It replaces the domain favicon on the
 * Company avatar. Each upload or replacement bumps the logo's own version,
 * which the web uses both as the compare-and-set key and to cache-bust the
 * image URL.
 */

export type CompanyLogoActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type StoredCompanyLogo = Readonly<{
  bytes: Uint8Array;
  lockVersion: string;
  mediaType: CompanyLogoMediaType;
  sha256: string;
}>;

export type CompanyLogoLoadResult =
  | Readonly<{ logo: StoredCompanyLogo; outcome: "loaded" }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type UploadCompanyLogoPortCommand = CompanyLogoActor &
  Readonly<{
    bytes: Uint8Array;
    companyId: string;
    correlationId: string;
    /** Null when the Member saw no uploaded logo. */
    expectedLockVersion: string | null;
    idempotencyKey: string;
    mediaType: CompanyLogoMediaType;
  }>;

export type CompanyLogoUploadResult =
  | Readonly<{
      lockVersion: string;
      outcome: "uploaded";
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

export interface CompanyLogoPort {
  readonly loadCompanyLogo: (
    actor: CompanyLogoActor,
    companyId: string,
  ) => Promise<CompanyLogoLoadResult>;
  readonly uploadCompanyLogo: (
    command: UploadCompanyLogoPortCommand,
  ) => Promise<CompanyLogoUploadResult>;
}

export type UploadCompanyLogoCommand = CompanyLogoActor &
  Readonly<{
    bytes: Uint8Array;
    companyId: string;
    correlationId: string;
    expectedLockVersion: string | null;
    idempotencyKey: string;
  }>;

export type UploadCompanyLogoResult =
  | CompanyLogoUploadResult
  | Readonly<{ code: CompanyLogoParseErrorCode; outcome: "invalid_input" }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const lockVersionPattern = /^(0|[1-9]\d{0,17})$/u;

export async function loadCompanyLogo(
  port: CompanyLogoPort,
  actor: CompanyLogoActor,
  companyId: string,
): Promise<CompanyLogoLoadResult> {
  if (!uuidPattern.test(companyId)) {
    return Object.freeze({ outcome: "not_found" });
  }
  return port.loadCompanyLogo(actor, companyId);
}

/**
 * Check the file and store it. The media type comes from the bytes, never
 * from the browser. The database repeats the size and signature checks and
 * refuses an inactive Member or Company, a stale logo version and a replayed
 * key that carries a different file.
 */
export async function uploadCompanyLogo(
  port: CompanyLogoPort,
  command: UploadCompanyLogoCommand,
): Promise<UploadCompanyLogoResult> {
  if (
    !uuidPattern.test(command.companyId) ||
    !uuidPattern.test(command.idempotencyKey) ||
    !uuidPattern.test(command.correlationId) ||
    (command.expectedLockVersion !== null &&
      !lockVersionPattern.test(command.expectedLockVersion))
  ) {
    return Object.freeze({ outcome: "invalid_request" });
  }
  const logo = parseCompanyLogo(command.bytes);
  if (!logo.ok) {
    return Object.freeze({ code: logo.error.code, outcome: "invalid_input" });
  }
  return port.uploadCompanyLogo({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    bytes: logo.value.bytes,
    companyId: command.companyId,
    correlationId: command.correlationId,
    expectedLockVersion: command.expectedLockVersion,
    idempotencyKey: command.idempotencyKey,
    mediaType: logo.value.mediaType,
  });
}
