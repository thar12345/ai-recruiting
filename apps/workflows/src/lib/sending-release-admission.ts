import { createHash } from "node:crypto";

import type {
  SendingReleaseEffectAdmissionPort,
  SendingReleaseEffectAdmissionRequest,
  SendingReleaseEffectAdmissionResult,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";

import { workflowsLogger } from "../observability";

export type SendingReleaseEffectAdmissionStoreRequest = Readonly<{
  controlRequestId: string;
  expectedClaimToken: string;
  expectedClaimGeneration: number;
  expectedEffectClaimToken: string;
  expectedEffectClaimGeneration: number;
  providerCredentialSha256: string;
  correlationId: string;
}>;

export interface SendingReleaseEffectAdmissionStore {
  admitSendingReleaseEffect(
    request: SendingReleaseEffectAdmissionStoreRequest,
  ): Promise<SendingReleaseEffectAdmissionResult>;
}

function credentialSha256(credential: string): string {
  return `sha256:${createHash("sha256").update(credential, "utf8").digest("hex")}`;
}

export const unavailableSendingReleaseEffectAdmission: SendingReleaseEffectAdmissionPort =
  Object.freeze({
    admit: async () => Object.freeze({ outcome: "unavailable" as const }),
  });

/** Records a timed-out admission check apart from a refusal or an outage. The
 * line carries the operation and elapsed time only: no identifier, credential
 * or database error text. */
async function reportingTimeout(
  operation: SendingReleaseEffectAdmissionRequest["operation"],
  admit: () => Promise<SendingReleaseEffectAdmissionResult>,
): Promise<SendingReleaseEffectAdmissionResult> {
  const startedAt = performance.now();
  const result = await admit();
  if (result.outcome === "unavailable" && result.cause === "database_timeout")
    workflowsLogger.warn(
      {
        operation,
        elapsed_ms: Math.round(performance.now() - startedAt),
        reason_code: "release_authority_timeout",
      },
      "sending_release_admission_timed_out",
    );
  return result;
}

/** Add the workflow-owned credential binding without mutating a shared store. */
export function bindSendingReleaseEffectAdmission<T extends object>(
  store: T,
  admission: SendingReleaseEffectAdmissionPort,
): T & SendingReleaseEffectAdmissionPort {
  const ports = { ...store };
  Reflect.deleteProperty(ports, "admissionPolicy");
  const bound = Object.assign(ports, admission);
  Object.freeze(bound);
  return bound;
}

/**
 * Fail-closed release authority composition. The release gate deliberately
 * applies to activation and resume as well as lead add; pause, stop and reads
 * do not use this port and remain available after revocation.
 */
export function createSendingReleaseEffectAdmission(
  config: Pick<
    WorkflowsConfig,
    | "instantlyApiKey"
    | "instantlyProviderExecutionEnabled"
    | "sendingReleaseEnabled"
    | "sendingScopedAcceptance"
  >,
  store:
    | (SendingReleaseEffectAdmissionStore &
        Partial<{
          admitScopedSendingControl(
            request: SendingReleaseEffectAdmissionStoreRequest & {
              grantId: string;
            },
          ): Promise<SendingReleaseEffectAdmissionResult>;
        }>)
    | null,
): SendingReleaseEffectAdmissionPort {
  if (
    !config.instantlyProviderExecutionEnabled ||
    !config.sendingReleaseEnabled ||
    config.instantlyApiKey === undefined ||
    store === null
  )
    return config.sendingScopedAcceptance === undefined
      ? unavailableSendingReleaseEffectAdmission
      : Object.freeze({
          admissionPolicy: "scoped_acceptance_v1" as const,
          admit: unavailableSendingReleaseEffectAdmission.admit,
        });

  const providerCredentialSha256 = credentialSha256(config.instantlyApiKey);
  const scoped = config.sendingScopedAcceptance;
  if (scoped !== undefined)
    return Object.freeze({
      admissionPolicy: "scoped_acceptance_v1" as const,
      admit: (request: SendingReleaseEffectAdmissionRequest) => {
        const admitScoped = store.admitScopedSendingControl;
        return request.operation === "lead_resume" ||
          typeof admitScoped !== "function"
          ? Promise.resolve({ outcome: "unavailable" as const })
          : reportingTimeout(request.operation, () =>
              admitScoped.call(store, {
                grantId: scoped.grantId,
                controlRequestId: request.controlRequestId,
                expectedClaimToken: request.ownerToken,
                expectedClaimGeneration: request.ownerGeneration,
                expectedEffectClaimToken: request.effectToken,
                expectedEffectClaimGeneration: request.effectGeneration,
                providerCredentialSha256,
                correlationId: request.correlationId,
              }),
            );
      },
    });
  return Object.freeze({
    admit: (request: SendingReleaseEffectAdmissionRequest) =>
      reportingTimeout(request.operation, () =>
        store.admitSendingReleaseEffect({
          controlRequestId: request.controlRequestId,
          expectedClaimToken: request.ownerToken,
          expectedClaimGeneration: request.ownerGeneration,
          expectedEffectClaimToken: request.effectToken,
          expectedEffectClaimGeneration: request.effectGeneration,
          providerCredentialSha256,
          correlationId: request.correlationId,
        }),
      ),
  });
}
