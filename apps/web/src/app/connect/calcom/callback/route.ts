import { createHandleCalcomCallback } from "@/features/calcom/calcom-callback.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = createHandleCalcomCallback();

export async function GET(request: Request): Promise<Response> {
  return handle(request);
}
