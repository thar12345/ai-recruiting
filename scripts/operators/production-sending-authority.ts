import { createHash, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";

import {
  executeSendingReleaseAuthorityOperation,
  loadSendingReleaseAuthorityRuntimeConfig,
  parseSendingReleaseAuthorityArguments,
  type SendingReleaseAuthorityArguments,
} from "./sending-release-authority.js";

const failure = "Production sending authority operation failed.";
const common = ["actorMemberId", "correlationId"] as const;
const operationKeys = {
  "record-capability": [
    ...common,
    "providerConnectionId",
    "providerWorkspaceKey",
    "providerCredentialDigest",
    "evidenceDigest",
    "observedAt",
    "validUntil",
  ],
  authorize: [
    ...common,
    "capabilityEvidenceId",
    "reason",
    "validFrom",
    "validUntil",
    "idempotencyKey",
  ],
  revoke: [...common, "authorizationId", "reason", "idempotencyKey"],
} as const;

/** JSON is data throughout dispatch; operator-supplied text never becomes shell. */
export function parseProductionSendingAuthorityRequest(
  operation: string | undefined,
  raw: string | undefined,
): SendingReleaseAuthorityArguments | null {
  if (
    raw === undefined ||
    Buffer.byteLength(raw, "utf8") > 16_384 ||
    (operation !== "record-capability" &&
      operation !== "authorize" &&
      operation !== "revoke")
  )
    return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== "object" || Array.isArray(value))
      return null;
    const keys = operationKeys[operation];
    if (Object.keys(value).length !== keys.length) return null;
    const args = [operation, "--environment", "production"];
    for (const key of keys) {
      if (!Object.hasOwn(value, key)) return null;
      const field: unknown = Reflect.get(value, key);
      if (typeof field !== "string") return null;
      args.push(
        `--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
        field,
      );
    }
    return parseSendingReleaseAuthorityArguments(args) ?? null;
  } catch {
    return null;
  }
}

export type ProductionSendingAuthorityInput = Readonly<{
  operation?: string | undefined;
  requestJson?: string | undefined;
  reviewedEvidence?: string | undefined;
  instantlyApiKey?: string | undefined;
}>;

export async function runProductionSendingAuthority(
  input: ProductionSendingAuthorityInput,
  dependencies = {
    loadConfig: () => loadSendingReleaseAuthorityRuntimeConfig("production"),
    execute: executeSendingReleaseAuthorityOperation,
    stdout: (value: string) => {
      process.stdout.write(value);
    },
    stderr: (value: string) => {
      process.stderr.write(value);
    },
  },
): Promise<number> {
  let stage:
    | "request-validation"
    | "evidence-review"
    | "credential-presence"
    | "credential-binding"
    | "runtime-config"
    | "database-operation"
    | "receipt-output" = "request-validation";
  try {
    const request = parseProductionSendingAuthorityRequest(
      input.operation,
      input.requestJson,
    );
    if (request === null) throw new Error(failure);
    if (request.operation === "record-capability") {
      stage = "evidence-review";
      if (input.reviewedEvidence !== "true") throw new Error(failure);
      stage = "credential-presence";
      if (
        input.instantlyApiKey === undefined ||
        input.instantlyApiKey.trim() === ""
      )
        throw new Error(failure);
      stage = "credential-binding";
      const actual = `sha256:${createHash("sha256").update(input.instantlyApiKey.trim()).digest("hex")}`;
      if (
        !timingSafeEqual(
          Buffer.from(actual),
          Buffer.from(request.providerCredentialDigest),
        )
      )
        throw new Error(failure);
    }
    stage = "runtime-config";
    const config = dependencies.loadConfig();
    stage = "database-operation";
    const result = await dependencies.execute(config, request);
    stage = "receipt-output";
    dependencies.stdout(`${JSON.stringify(result)}\n`);
    return 0;
  } catch {
    dependencies.stderr(`${failure} stage=${stage}\n`);
    return 1;
  }
}

export function readEnvironment() {
  return {
    PROVENA_SENDING_AUTHORITY_OPERATION:
      process.env.PROVENA_SENDING_AUTHORITY_OPERATION,
    PROVENA_SENDING_AUTHORITY_REQUEST:
      process.env.PROVENA_SENDING_AUTHORITY_REQUEST,
    PROVENA_SENDING_EVIDENCE_REVIEWED:
      process.env.PROVENA_SENDING_EVIDENCE_REVIEWED,
    INSTANTLY_API_KEY: process.env.INSTANTLY_API_KEY,
  };
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const environment = readEnvironment();
  void runProductionSendingAuthority({
    operation: environment.PROVENA_SENDING_AUTHORITY_OPERATION,
    requestJson: environment.PROVENA_SENDING_AUTHORITY_REQUEST,
    reviewedEvidence: environment.PROVENA_SENDING_EVIDENCE_REVIEWED,
    instantlyApiKey: environment.INSTANTLY_API_KEY,
  }).then((code) => {
    process.exitCode = code;
  });
}
