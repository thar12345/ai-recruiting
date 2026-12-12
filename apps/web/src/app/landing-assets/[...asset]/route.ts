import { readFile } from "node:fs/promises";
import path from "node:path";

import { landingDirectory } from "@/features/landing/landing-directory.server";

export const runtime = "nodejs";

const mediaTypes = new Map([
  [".jpg", "image/jpeg"],
  [".svg", "image/svg+xml"],
  [".webp", "image/webp"],
  [".woff2", "font/woff2"],
]);
const pageFileTypes = new Map([
  ["styles.css", "text/css"],
  ["site.js", "text/javascript"],
]);

export async function GET(
  _request: Request,
  context: RouteContext<"/landing-assets/[...asset]">,
): Promise<Response> {
  const { asset } = await context.params;
  const [directoryOrFile, filename] = asset;
  let contentType: string | undefined;

  if (asset.length === 1 && directoryOrFile !== undefined) {
    contentType = pageFileTypes.get(directoryOrFile);
  } else if (asset.length === 2 && filename !== undefined) {
    if (directoryOrFile === "intelligence") {
      contentType = pageFileTypes.get(filename);
    } else if (
      directoryOrFile === "assets" &&
      /^[a-z0-9-]+\.[a-z0-9]+$/u.test(filename)
    ) {
      contentType = mediaTypes.get(path.extname(filename));
    }
  }

  if (contentType === undefined) return new Response(null, { status: 404 });

  try {
    const data = await readFile(path.join(landingDirectory, ...asset));
    return new Response(new Uint8Array(data), {
      headers: {
        "Cache-Control": "public, max-age=300",
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return new Response(null, { status: 404 });
    }
    throw error;
  }
}
