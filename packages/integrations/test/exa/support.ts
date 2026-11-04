import { vi } from "vitest";

export const syntheticApiKey = "synthetic-exa-key-for-tests";

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function context(offsetMs = 10_000) {
  return {
    correlationId: "synthetic-correlation",
    deadline: new Date(Date.now() + offsetMs),
  };
}

/** A fetch that records its calls and answers each with the next response. */
export function scriptedFetch(
  ...responses: (() => Promise<Response> | Response)[]
) {
  const answer = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();
    if (next === undefined) throw new Error("no scripted response");
    return next();
  });
  return answer;
}
