import { type NextRequest, NextResponse } from "next/server";

import { readActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const landingOrigin =
  "https://provena-cofounder-preview.stormy-auk-0564.chatgpt.site";
const cacheHeaders = { "Cache-Control": "private, no-store" };

export function HEAD(request: NextRequest): NextResponse {
  if (request.headers.get("origin") !== landingOrigin) {
    return new NextResponse(null, { status: 404, headers: cacheHeaders });
  }
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...cacheHeaders,
      "Access-Control-Allow-Origin": landingOrigin,
      Vary: "Origin",
    },
  });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { headers } = request;
  if (
    request.nextUrl.search !== "" ||
    headers.get("sec-fetch-mode") !== "navigate" ||
    headers.get("sec-fetch-dest") !== "document"
  ) {
    return new NextResponse(null, { status: 404, headers: cacheHeaders });
  }

  const destination = new URL("/", landingOrigin);
  const referer = headers.get("referer");
  const fromLanding =
    referer === landingOrigin || referer?.startsWith(`${landingOrigin}/`);
  // A top-level visit uses the ordinary OS session cookie. Only an active
  // Member decision returns to the fixed landing origin; no identity crosses.
  let active = false;
  if (fromLanding) {
    try {
      active = (await readActiveMember()).status === "active";
    } catch {
      // Return to the preview even if authentication is unavailable.
    }
  }
  destination.hash = active
    ? "provena-session-active"
    : "provena-session-inactive";
  return NextResponse.redirect(destination, {
    status: 303,
    headers: { ...cacheHeaders, "Referrer-Policy": "no-referrer" },
  });
}
