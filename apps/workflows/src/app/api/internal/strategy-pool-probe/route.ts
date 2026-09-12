import { randomUUID } from "node:crypto";
import { estimateStrategyPoolSize } from "@provena/application";
import { loadWorkflowsConfig } from "@provena/config/workflows";
import { strategyPoolProbeRequestSchema } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { createCrustStrategyPoolProbe } from "@provena/integrations/crust";
import { bearerTokenMatches } from "../../../../lib/bearer-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Four routes, each possibly waiting once for the shared Search permit.
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };
const unavailable = () =>
  Response.json(
    { outcome: "unavailable", totalCount: null, observedAt: null, routes: [] },
    { status: 503, headers },
  );

async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader || Number(request.headers.get("content-length")) > 2_048)
    throw new Error("Invalid pool probe body.");
  let size = 0;
  const chunks: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      void reader.cancel().catch(() => undefined);
      reject(new Error("Pool probe body deadline."));
    }, 5_000);
  });
  try {
    for (;;) {
      const part = await Promise.race([reader.read(), timeout]);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 2_048) throw new Error("Invalid pool probe body.");
      chunks.push(part.value);
    }
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    void reader.cancel().catch(() => undefined);
  }
}

/** The authenticated web server supplies Member IDs; PostgreSQL verifies that pair. */
export async function POST(request: Request) {
  let database: Database | undefined;
  try {
    const config = loadWorkflowsConfig();
    if (
      !bearerTokenMatches(
        request.headers.get("authorization"),
        config.internalServiceToken,
      )
    )
      return new Response(null, { status: 401, headers });
    if (!config.a4StrategyPoolProbeEnabled || !config.crustDataApiKey)
      return unavailable();
    const parsed = strategyPoolProbeRequestSchema.safeParse(
      await readBody(request),
    );
    if (!parsed.success) return new Response(null, { status: 400, headers });
    database = createDatabase(config.workerDatabaseUrl, { runtime: "worker" });
    const result = await estimateStrategyPoolSize(parsed.data, {
      store: database,
      provider: createCrustStrategyPoolProbe({
        apiKey: config.crustDataApiKey,
        fetchApi: fetch,
      }),
      newClaimToken: randomUUID,
      sleep: (milliseconds) =>
        new Promise((resolve) => setTimeout(resolve, milliseconds)),
    });
    return Response.json(result, { headers });
  } catch {
    return unavailable();
  } finally {
    await database?.close().catch(() => undefined);
  }
}
