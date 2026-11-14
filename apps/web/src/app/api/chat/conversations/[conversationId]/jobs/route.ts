import {
  createChatJobsHandler,
  productionChatJobsDependencies,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = createChatJobsHandler(productionChatJobsDependencies);

export async function GET(
  request: Request,
  context: { params: Promise<{ conversationId: string }> },
): Promise<Response> {
  const { conversationId } = await context.params;
  return handle(request, conversationId);
}
