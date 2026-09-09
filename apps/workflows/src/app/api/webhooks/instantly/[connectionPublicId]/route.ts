import { createInstantlyWebhookHandler } from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const handle = createInstantlyWebhookHandler();

export async function POST(
  request: Request,
  context: RouteContext<"/api/webhooks/instantly/[connectionPublicId]">,
): Promise<Response> {
  const { connectionPublicId } = await context.params;
  return handle(request, connectionPublicId);
}
