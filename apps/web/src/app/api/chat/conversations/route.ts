import {
  createChatConversationsHandler,
  productionChatConversationsDependencies,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = createChatConversationsHandler(
  productionChatConversationsDependencies,
);

/** A POST, so what the Member searches for never appears in a URL or a log. */
export async function POST(request: Request): Promise<Response> {
  return handle(request);
}
