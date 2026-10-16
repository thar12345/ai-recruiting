import "server-only";

import { loadCompanyLogo } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const paramsSchema = z.strictObject({ companyId: z.uuid() });
// The proxy marks every signed-in response private and no-store, so the
// logo is never cached; the avatar's `?v=` only makes a replacement re-render.
const privateHeaders = { "Cache-Control": "private, no-store" } as const;
const refusal = (status: number) =>
  new Response(null, { headers: privateHeaders, status });

/**
 * The bytes of a Company's uploaded logo for the avatar. The media type was
 * fixed from the file signature at upload, and the response forbids sniffing
 * and script so a stored file can only ever render as an image.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  const actor = await requireActiveMember();
  const params = paramsSchema.safeParse(await context.params);
  if (!params.success) return refusal(404);

  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadCompanyLogo(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      params.data.companyId,
    );
    if (result.outcome === "actor_forbidden") return refusal(403);
    if (result.outcome !== "loaded") return refusal(404);

    const { logo } = result;
    return new Response(Uint8Array.from(logo.bytes).buffer, {
      headers: {
        ...privateHeaders,
        "Content-Disposition": "inline",
        "Content-Length": String(logo.bytes.byteLength),
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Content-Type": logo.mediaType,
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return refusal(503);
  } finally {
    await database?.close().catch(() => undefined);
  }
}
