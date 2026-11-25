import { createCalcomWebhookHandler } from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const handle = createCalcomWebhookHandler();

export async function POST(
  request: Request,
  context: RouteContext<"/api/webhooks/calcom/[connectionPublicId]">,
): Promise<Response> {
  const { connectionPublicId } = await context.params;
  return handle(request, connectionPublicId);
}
