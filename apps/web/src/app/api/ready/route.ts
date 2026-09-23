import { createHash, timingSafeEqual } from "node:crypto";

import {
  loadWebReadinessConfig,
  type WebReadinessConfig,
} from "@provena/config/web-readiness";
import {
  createDatabase,
  MAX_SCHEMA_REVISION,
  WEB_MIN_SCHEMA_REVISION,
  type Database,
} from "@provena/database";
import {
  contextFromHeaders,
  runWithObservabilityContext,
} from "@provena/observability";

import { webLogger } from "@/observability";

export const runtime = "nodejs";

type ReadinessFailureReason =
  "database_unreachable" | "initializing" | "schema_incompatible";

const responseHeaders = { "Cache-Control": "no-store" } as const;

function unauthorizedResponse(): Response {
  return Response.json(
    { status: "unauthorized" },
    {
      status: 401,
      headers: {
        ...responseHeaders,
        "WWW-Authenticate": "Bearer",
      },
    },
  );
}

function failureResponse(reason: ReadinessFailureReason): Response {
  return Response.json(
    { reason, status: "unavailable" },
    { status: 503, headers: responseHeaders },
  );
}

function isAuthorized(request: Request, expectedToken: string): boolean {
  const authorization = request.headers.get("authorization");
  const prefix = "Bearer ";
  if (authorization === null || !authorization.startsWith(prefix)) return false;

  const presentedToken = authorization.slice(prefix.length);
  const expectedDigest = createHash("sha256").update(expectedToken).digest();
  const presentedDigest = createHash("sha256").update(presentedToken).digest();
  return timingSafeEqual(expectedDigest, presentedDigest);
}

function logFailure(reason: ReadinessFailureReason): void {
  webLogger.error({ reason }, "readiness_failed");
}

async function checkReadiness(request: Request): Promise<Response> {
  let config: WebReadinessConfig;
  try {
    config = loadWebReadinessConfig();
  } catch {
    logFailure("initializing");
    return failureResponse("initializing");
  }

  if (!isAuthorized(request, config.healthcheckToken)) {
    return unauthorizedResponse();
  }

  let database: Database | undefined;
  let databaseFailure = false;
  let compatibility:
    Awaited<ReturnType<Database["checkSchemaCompatibility"]>> | undefined;

  try {
    database = createDatabase(config.databaseUrl, {
      runtime: "web-readiness",
    });
    compatibility = await database.checkSchemaCompatibility();
  } catch {
    databaseFailure = true;
  }

  if (database !== undefined) {
    try {
      await database.close();
    } catch {
      databaseFailure = true;
    }
  }

  if (databaseFailure || compatibility === undefined) {
    logFailure("database_unreachable");
    return failureResponse("database_unreachable");
  }

  if (compatibility.status === "incompatible") {
    logFailure("schema_incompatible");
    return failureResponse("schema_incompatible");
  }

  return Response.json(
    {
      minimumRuntimeSchemaRevision: compatibility.minimumRuntimeRevision,
      runtimeMaximumSchemaRevision: MAX_SCHEMA_REVISION,
      runtimeMinimumSchemaRevision: WEB_MIN_SCHEMA_REVISION,
      schemaRevision: compatibility.currentRevision,
      sendingReleaseEnabled: config.sendingReleaseEnabled,
      slackClientApprovalEnabled: config.slackClientApprovalEnabled,
      status: "ready",
    },
    { status: 200, headers: responseHeaders },
  );
}

export async function GET(request: Request): Promise<Response> {
  return runWithObservabilityContext(contextFromHeaders(request.headers), () =>
    checkReadiness(request),
  );
}
