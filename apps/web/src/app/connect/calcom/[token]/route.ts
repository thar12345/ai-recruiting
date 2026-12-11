import { redirectLegacyCalcomLink } from "@/features/booking-sync/legacy-calcom-link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: RouteContext<"/connect/calcom/[token]">,
): Promise<Response> {
  return redirectLegacyCalcomLink((await context.params).token);
}
