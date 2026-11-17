import {
  createChatPackPanelHandler,
  productionChatPackPanelDependencies,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = createChatPackPanelHandler(productionChatPackPanelDependencies);

export async function GET(
  request: Request,
  context: { params: Promise<{ conversationId: string; packId: string }> },
): Promise<Response> {
  const { conversationId, packId } = await context.params;
  return handle(request, { conversationId, packId });
}
