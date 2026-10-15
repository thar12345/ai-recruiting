import "server-only";

import { loadCompanyLogo } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const paramsSchema = z.strictObject({ companyId: z.uuid() });
const versionPattern = /^(0|[1-9]\d{0,17})$/u;
const refusal = (status: number) =>
  new Response(null, {
    headers: { "Cache-Control": "private, no-store" },
    status,
  });

/** The single `v` query value, or null when it is absent or repeated. */
function readVersion(url: string): string | null {
  const values = new URL(url).searchParams.getAll("v");
  return values.length === 1 && versionPattern.test(values[0] ?? "")
    ? (values[0] ?? null)
    : null;
}

/**
 * The bytes of a Company's uploaded logo for the avatar. The media type was
 * fixed from the file signature at upload, and the response forbids sniffing
 * and script so a stored file can only ever render as an image. A request
 * naming the stored version may be cached for good, because a replacement
 * always carries a new version.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  const actor = await requireActiveMember();
  const params = paramsSchema.safeParse(await context.params);
  if (!params.success) return refusal(404);
  const requestedVersion = readVersion(request.url);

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
        "Cache-Control":
          requestedVersion === logo.lockVersion
            ? "private, max-age=31536000, immutable"
            : "private, no-cache",
        "Content-Disposition": "inline",
        "Content-Length": String(logo.bytes.byteLength),
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Content-Type": logo.mediaType,
        "Cross-Origin-Resource-Policy": "same-origin",
        ETag: `"${logo.sha256}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return refusal(503);
  } finally {
    await database?.close().catch(() => undefined);
  }
}
