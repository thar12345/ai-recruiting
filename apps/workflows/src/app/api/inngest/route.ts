import {
  loadWorkflowsConfig,
  type WorkflowsConfig,
} from "@provena/config/workflows";
import type { NextRequest } from "next/server";
import { serve } from "inngest/next";

import { createInngestClient } from "../../../inngest/client";
import { createInfrastructureCanary } from "../../../inngest/infrastructure-canary";

export const runtime = "nodejs";
export const maxDuration = 300;

type Method = "GET" | "POST" | "PUT";

function unavailableResponse(): Response {
  return Response.json(
    { status: "unavailable" },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

function createHandlers(config: WorkflowsConfig) {
  const client = createInngestClient(config);
  return serve({
    client,
    functions: [createInfrastructureCanary(client)],
  });
}

async function handle(
  method: Method,
  request: NextRequest,
  context: unknown,
): Promise<Response> {
  let config: WorkflowsConfig;
  try {
    config = loadWorkflowsConfig();
  } catch {
    return unavailableResponse();
  }

  return createHandlers(config)[method](request, context);
}

export function GET(request: NextRequest, context: unknown): Promise<Response> {
  return handle("GET", request, context);
}

export function POST(
  request: NextRequest,
  context: unknown,
): Promise<Response> {
  return handle("POST", request, context);
}

export function PUT(request: NextRequest, context: unknown): Promise<Response> {
  return handle("PUT", request, context);
}
