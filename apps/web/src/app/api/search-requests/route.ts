import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";

import { webLogger } from "@/observability";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import { createSearchRequestHandler } from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export const POST = createSearchRequestHandler({
  loadAppOrigin: () => loadWebServerConfig().appOrigin,
  enqueue: async (...args) => {
    const database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    try {
      return await database.enqueueLandingSearchRequest(...args);
    } finally {
      await database.close();
    }
  },
  wake: scheduleCommittedOutboxWake,
  reportUnavailable: (correlationId) =>
    webLogger.warn(
      {
        correlation_id: correlationId,
        failure_code: "intake_unavailable",
      },
      "landing_search_request_unavailable",
    ),
});
