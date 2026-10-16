import "server-only";

import { randomUUID } from "node:crypto";
import { sendingOrderRequestSchema } from "@provena/contracts";

import { requireActiveMember } from "@/lib/auth/require-member";
import { requestSendingOrderCheck } from "@/lib/workflows/sending-orders-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request): Promise<Response> {
  await requireActiveMember();
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  ) {
    return new Response(null, { status: 415, headers });
  }
  const body: unknown = await request.json().catch(() => null);
  const parsed = sendingOrderRequestSchema.safeParse(body);
  if (!parsed.success || parsed.data.mode !== "suggestions") {
    return new Response(null, { status: 400, headers });
  }
  const response = await requestSendingOrderCheck(parsed.data, randomUUID());
  return Response.json(response, { headers });
}
