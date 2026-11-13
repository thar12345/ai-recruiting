import { after } from "next/server";

import {
  createChatTurnsHandler,
  productionChatTurnsDependencies,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The database lease is 330 seconds and the runner stops at 240, so the hosted
// plan's limit for this route must be at least this long.
export const maxDuration = 300;

const handle = createChatTurnsHandler({
  ...productionChatTurnsDependencies,
  schedule: (task) => after(task),
});

export async function POST(request: Request): Promise<Response> {
  return handle(request);
}
