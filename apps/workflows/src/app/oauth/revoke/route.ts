import { productionMcpOAuthDependencies } from "../../../lib/mcp-oauth-runtime";
import { createRevokeHandler } from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const handle = createRevokeHandler(productionMcpOAuthDependencies);

export function POST(request: Request): Promise<Response> {
  return handle(request);
}
