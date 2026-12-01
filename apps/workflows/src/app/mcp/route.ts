import {
  createMcpEndpointHandler,
  productionMcpEndpointDependencies,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Well under the 240 seconds an assistant waits for a call; no tool runs near it. */
export const maxDuration = 60;

const handle = createMcpEndpointHandler(productionMcpEndpointDependencies);

export function GET(request: Request): Promise<Response> {
  return handle(request);
}

export function POST(request: Request): Promise<Response> {
  return handle(request);
}

export function DELETE(request: Request): Promise<Response> {
  return handle(request);
}
