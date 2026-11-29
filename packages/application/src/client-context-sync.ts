import {
  clientContextSourceGroups,
  isClientContextSourceGroup,
  type ClientContextSourceGroup,
  type ContextRequestStatus,
} from "@provena/domain";

import type {
  ClientConnectionCallPort,
  McpConnectionScope,
} from "./client-connection-calls.ts";
import {
  listOpenContextAsks,
  recordContextAskResults,
  type ClientContextRequestPort,
  type ContextAskForConnection,
} from "./client-context-requests.ts";

/** The doors one sync touches, all of them scoped to the connection the token resolved. */
export type ContextSyncPorts = Pick<
  ClientConnectionCallPort,
  "recordReportedContextSources" | "loadClientConnectionStatus"
> &
  Pick<
    ClientContextRequestPort,
    "loadOpenContextAsks" | "recordContextAskResults"
  >;

export type StartContextSyncInput = Readonly<{
  scope: McpConnectionScope;
  /**
   * The kinds of source the assistant says it can reach, or null when it said nothing. An empty
   * list is a report: the assistant can reach none.
   */
  availableSourceGroups: readonly unknown[] | null;
}>;

export type StartContextSyncResult =
  | Readonly<{
      outcome: "started";
      companyName: string;
      allowedSourceGroups: readonly ClientContextSourceGroup[];
      truncated: boolean;
      asks: readonly ContextAskForConnection[];
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

const invalidRequest = Object.freeze({ outcome: "invalid_request" as const });
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

/** Unique known groups in canonical order, or null for anything else. Empty is allowed. */
function reportedGroups(
  raw: unknown,
): readonly ClientContextSourceGroup[] | null {
  if (!Array.isArray(raw)) return null;
  const chosen = new Set<string>();
  for (const value of raw as unknown[]) {
    if (!isClientContextSourceGroup(value) || chosen.has(value)) return null;
    chosen.add(value);
  }
  return clientContextSourceGroups.filter((group) => chosen.has(group));
}

/**
 * Begin a sync: remember, when the assistant said so, which kinds of source it can reach, then read
 * what Provena has asked this connection for. The report is stored before the read so a refusal of
 * the connection stops both. An ask the catalogue cannot describe throws, as the read does.
 */
export async function startContextSync(
  ports: Pick<
    ContextSyncPorts,
    "recordReportedContextSources" | "loadOpenContextAsks"
  >,
  input: StartContextSyncInput,
): Promise<StartContextSyncResult> {
  if (!isUuid(input.scope.connectionId) || !isUuid(input.scope.companyId))
    return invalidRequest;
  const groups =
    input.availableSourceGroups === null
      ? null
      : reportedGroups(input.availableSourceGroups);
  if (input.availableSourceGroups !== null && groups === null)
    return invalidRequest;
  if (groups !== null) {
    const recorded = await ports.recordReportedContextSources({
      connectionId: input.scope.connectionId,
      companyId: input.scope.companyId,
      sourceGroups: groups,
    });
    if (recorded.outcome !== "recorded") return recorded;
  }
  const listed = await listOpenContextAsks(ports, input.scope);
  if (listed.outcome !== "loaded") return listed;
  return {
    outcome: "started",
    companyName: listed.companyName,
    allowedSourceGroups: listed.allowedSourceGroups,
    truncated: listed.truncated,
    asks: listed.asks,
  };
}

export type FinishContextRequestInput = Readonly<{
  scope: McpConnectionScope;
  requestId: unknown;
  results: unknown;
  correlationId: unknown;
}>;

export type FinishContextRequestResult =
  | Readonly<{
      outcome: "recorded";
      requestStatus: ContextRequestStatus;
      recordedCount: number;
      alreadyReportedCount: number;
      /** Asks of this request still without a result from this connection. */
      openAskCount: number;
      /**
       * Whether any ask is still open for this connection, in this or another request. Null when
       * the connection could not be read back after the report was stored.
       */
      anythingStillOpen: boolean | null;
    }>
  | Readonly<{
      outcome: "request_closed";
      requestStatus: ContextRequestStatus;
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

/**
 * Report what this connection found for the asks of one request, then say whether anything is still
 * open for it. The report is validated whole before the database sees it. A failure of the
 * read-back after a stored report propagates: repeating the report is harmless, because the first
 * report of an ask wins.
 */
export async function finishContextRequest(
  ports: Pick<
    ContextSyncPorts,
    "recordContextAskResults" | "loadClientConnectionStatus"
  >,
  input: FinishContextRequestInput,
): Promise<FinishContextRequestResult> {
  const recorded = await recordContextAskResults(ports, input);
  if (recorded.outcome === "request_closed")
    return { outcome: "request_closed", requestStatus: recorded.status };
  if (recorded.outcome !== "recorded") return recorded;
  const status = await ports.loadClientConnectionStatus({
    connectionId: input.scope.connectionId,
    companyId: input.scope.companyId,
  });
  return {
    outcome: "recorded",
    requestStatus: recorded.status,
    recordedCount: recorded.recordedCount,
    alreadyReportedCount: recorded.alreadyReportedCount,
    openAskCount: recorded.openAskCount,
    anythingStillOpen: status.outcome === "loaded" ? status.openRequest : null,
  };
}
