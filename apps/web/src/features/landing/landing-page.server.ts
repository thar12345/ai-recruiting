import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { landingDirectory } from "./landing-directory.server";
import { fillLandingTemplate } from "./landing-pages";

export async function landingPageResponse(
  templatePath: string,
  messages: Readonly<Record<string, string>>,
): Promise<Response> {
  const template = await readFile(
    path.join(landingDirectory, templatePath),
    "utf8",
  );

  return new Response(fillLandingTemplate(template, messages), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; media-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}
