import { createHandleBookingCallback } from "@/features/booking-sync/booking-callback.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = createHandleBookingCallback("calcom");

export async function GET(request: Request): Promise<Response> {
  return handle(request);
}
