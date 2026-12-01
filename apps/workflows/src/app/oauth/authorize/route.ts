import { productionMcpOAuthDependencies } from "../../../lib/mcp-oauth-runtime";
import { createAuthorizeHandler } from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** A metadata document fetch is bounded at five seconds, inside this. */
export const maxDuration = 15;

const handle = createAuthorizeHandler(productionMcpOAuthDependencies);

export function GET(request: Request): Promise<Response> {
  return handle(request);
}
