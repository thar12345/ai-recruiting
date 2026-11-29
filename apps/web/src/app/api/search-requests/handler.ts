import { randomUUID } from "node:crypto";

import type { LandingSearchIntakePort } from "@provena/application";
import type { WebServerConfig } from "@provena/config/web-server";
import { landingSearchSubmissionSchema } from "@provena/contracts";
import { readBoundedBody } from "@provena/integrations/slack/ingress";

type SearchRequestHandlerDependencies = Readonly<{
  loadOriginConfig: () => Pick<WebServerConfig, "appEnv" | "appOrigin">;
  enqueue: LandingSearchIntakePort["enqueueLandingSearchRequest"];
  wake: (input: { correlationId: string; outboxEventId: string }) => void;
  reportUnavailable: (correlationId: string) => void;
}>;

const maximumBodyBytes = 8192;

function respond(
  status: number,
  outcome: string,
  headers?: Record<string, string>,
): Response {
  return Response.json(
    { outcome },
    { status, headers: { "Cache-Control": "private, no-store", ...headers } },
  );
}

export function createSearchRequestHandler(
  dependencies: SearchRequestHandlerDependencies,
) {
  return async function POST(request: Request): Promise<Response> {
    const correlationId = randomUUID();
    let appOrigin: string;
    try {
      const config = dependencies.loadOriginConfig();
      const host = request.headers.get("host");
      appOrigin =
        config.appEnv === "local" &&
        host !== null &&
        /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/u.test(host)
          ? `${new URL(request.url).protocol}//${host}`
          : config.appOrigin;
    } catch {
      dependencies.reportUnavailable(correlationId);
      return respond(503, "unavailable");
    }
    if (request.headers.get("origin") !== appOrigin) {
      return respond(403, "invalid_request");
    }
    if (
      request.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() !== "application/json"
    ) {
      return respond(415, "invalid_request");
    }

    let input: unknown;
    try {
      const body = await readBoundedBody(request, maximumBodyBytes);
      if (!body.ok)
        return respond(
          body.reason === "too_large" ? 413 : 400,
          "invalid_request",
        );
      input = JSON.parse(body.text);
    } catch {
      return respond(400, "invalid_request");
    }

    const parsed = landingSearchSubmissionSchema.safeParse(input);
    if (!parsed.success) return respond(400, "invalid_request");

    let result;
    try {
      result = await dependencies.enqueue(
        parsed.data.requestId,
        correlationId,
        parsed.data.request,
      );
    } catch {
      dependencies.reportUnavailable(correlationId);
      return respond(503, "unavailable");
    }
    switch (result.outcome) {
      case "accepted":
        dependencies.wake({
          correlationId,
          outboxEventId: result.outboxEventId,
        });
        return respond(201, "accepted");
      case "duplicate":
        return respond(200, "accepted");
      case "conflict":
        return respond(409, "invalid_request");
      case "invalid":
        return respond(400, "invalid_request");
      case "rate_limited":
        return respond(429, "rate_limited", { "Retry-After": "3600" });
    }
  };
}
