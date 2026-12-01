import { productionMcpOAuthDependencies } from "../../../lib/mcp-oauth-runtime";
import { createTokenHandler } from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Claude waits ten seconds for a token, thirty for a refresh. */
export const maxDuration = 10;

const handle = createTokenHandler(productionMcpOAuthDependencies);

export function POST(request: Request): Promise<Response> {
  return handle(request);
}
