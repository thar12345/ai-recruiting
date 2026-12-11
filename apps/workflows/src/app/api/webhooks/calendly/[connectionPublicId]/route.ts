import {
  calendlyWebhookDependencies,
  createCalendlyWebhookHandler,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function POST(
  request: Request,
  context: RouteContext<"/api/webhooks/calendly/[connectionPublicId]">,
): Promise<Response> {
  const { connectionPublicId } = await context.params;
  // The configuration is read per delivery, as the cal.com route reads it.
  return createCalendlyWebhookHandler(calendlyWebhookDependencies())(
    request,
    connectionPublicId,
  );
}
