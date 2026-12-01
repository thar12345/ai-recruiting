import { productionMcpOAuthDependencies } from "../../../../lib/mcp-oauth-runtime";
import { createProtectedResourceHandler } from "../handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Claude waits ten seconds for discovery; this route reads no database. */
export const maxDuration = 5;

const handle = createProtectedResourceHandler(productionMcpOAuthDependencies);

export function GET(): Promise<Response> {
  return handle();
}
