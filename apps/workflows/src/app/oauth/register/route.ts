import { productionMcpOAuthDependencies } from "../../../lib/mcp-oauth-runtime";
import { createRegisterHandler } from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Claude waits ten seconds for registration. */
export const maxDuration = 10;

const handle = createRegisterHandler(productionMcpOAuthDependencies);

export function POST(request: Request): Promise<Response> {
  return handle(request);
}
