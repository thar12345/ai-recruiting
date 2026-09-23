import { after } from "next/server";

import {
  createSlackEventsHandler,
  productionSlackEventsDependencies,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const handle = createSlackEventsHandler({
  ...productionSlackEventsDependencies,
  schedule: (task) => after(task),
});

export async function POST(request: Request): Promise<Response> {
  return handle(request);
}
