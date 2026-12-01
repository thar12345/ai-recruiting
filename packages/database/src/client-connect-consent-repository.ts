import type {
  AcceptClientConnectionResult,
  ClientConnectConsentPort,
  DeclineClientConnectConsentResult,
  LoadClientConnectConsentResult,
} from "@provena/application";
import { clientContextSourceGroups } from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readMember,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

function document(rows: unknown): unknown {
  return readSingleRow(rows, ["value"]).value;
}
function hash(value: string): string {
  if (!/^[a-f0-9]{64}$/u.test(value)) fail();
  return value;
}
function identifier(value: string): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}
function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}

function loadResult(value: unknown): LoadClientConnectConsentResult {
  if (outcomeOf(value) !== "ready") {
    return {
      outcome: readMember(readRecord(value, ["outcome"]).outcome, [
        "unavailable",
        "invite_required",
      ]),
    };
  }
  const row = readRecord(value, [
    "outcome",
    "clientKind",
    "cimdClientId",
    "redirectUri",
    "handleExpiresAt",
    "contactEmail",
    "contactName",
    "companyMode",
    "companyName",
    "inviterName",
  ]);
  const clientKind = readMember(row.clientKind, ["cimd", "dynamic"]);
  const cimdClientId = readNullableString(row.cimdClientId);
  if ((clientKind === "cimd") !== (cimdClientId !== null)) fail();
  return {
    outcome: "ready",
    clientKind,
    cimdClientId,
    redirectUri: readString(row.redirectUri),
    handleExpiresAt: readTimestampText(row.handleExpiresAt),
    contactEmail: readString(row.contactEmail),
    contactName: readNullableString(row.contactName),
    companyMode: readMember(row.companyMode, ["existing", "new"]),
    companyName: readString(row.companyName),
    inviterName: readString(row.inviterName),
  };
}

function acceptResult(value: unknown): AcceptClientConnectionResult {
  if (outcomeOf(value) !== "connected") {
    return {
      outcome: readMember(readRecord(value, ["outcome"]).outcome, [
        "needs_review",
        "unavailable",
        "invite_required",
        "invalid_request",
      ]),
    };
  }
  const row = readRecord(value, [
    "outcome",
    "redirectUri",
    "state",
    "outboxEventId",
  ]);
  return {
    outcome: "connected",
    redirectUri: readString(row.redirectUri),
    state: readString(row.state),
    outboxEventId: readNullableUuid(row.outboxEventId),
  };
}

function declineResult(value: unknown): DeclineClientConnectConsentResult {
  if (outcomeOf(value) !== "declined") {
    readMember(readRecord(value, ["outcome"]).outcome, ["unavailable"]);
    return { outcome: "unavailable" };
  }
  const row = readRecord(value, ["outcome", "redirectUri", "state"]);
  return {
    outcome: "declined",
    redirectUri: readString(row.redirectUri),
    state: readString(row.state),
  };
}

export function createClientConnectConsentRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientConnectConsentPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    loadClientConnectConsent: (handleHash, inviteTokenHash) =>
      run(async () =>
        loadResult(
          document(
            await execute`select private.load_client_connect_consent(${hash(handleHash)}::text, ${inviteTokenHash === null ? null : hash(inviteTokenHash)}::text) as value`,
          ),
        ),
      ),
    acceptClientConnection: (command) =>
      run(async () => {
        if (
          command.sourceGroups.some(
            (group) => !clientContextSourceGroups.includes(group),
          )
        )
          fail();
        return acceptResult(
          document(
            await execute`select private.accept_client_connection(${hash(command.handleHash)}::text, ${hash(command.inviteTokenHash)}::text, ${command.contactName}::text, ${command.contactTitle}::text, ${command.companyName}::text, ${command.companyDomain}::text, ${[...command.sourceGroups]}::text[], ${hash(command.codeHash)}::text, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        );
      }),
    declineClientConnectConsent: (handleHash) =>
      run(async () =>
        declineResult(
          document(
            await execute`select private.decline_client_connect_consent(${hash(handleHash)}::text) as value`,
          ),
        ),
      ),
  };
}
