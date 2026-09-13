/**
 * Rate headers in the shape the live account sends them (PRO-184 and PRO-187
 * canaries) and the cooldown each must enforce with jitter fixed at zero.
 * Crust reports the window reset on every answer while requests remain, so
 * only a spent, unreported or refused window may hold the shared gates.
 */
export const crustRateWindowCases = [
  {
    window: "requests remain in the window",
    status: 200,
    headers: {
      "x-ratelimit-limit": "30",
      "x-ratelimit-remaining": "29",
      "x-ratelimit-reset": "60",
    },
    cooldownMs: null,
  },
  {
    window: "the window is spent",
    status: 200,
    headers: {
      "x-ratelimit-limit": "30",
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": "60",
    },
    cooldownMs: 60_000,
  },
  {
    window: "the remaining-requests header is missing",
    status: 200,
    headers: { "x-ratelimit-reset": "60" },
    cooldownMs: 60_000,
  },
  {
    window: "the provider refused the call with 429",
    status: 429,
    headers: {
      "x-ratelimit-limit": "30",
      "x-ratelimit-remaining": "5",
      "x-ratelimit-reset": "30",
    },
    cooldownMs: 30_000,
  },
] as const;

export type CrustRateWindowCase = (typeof crustRateWindowCases)[number];

/** A JSON answer carrying one case's status and rate headers. */
export function rateWindowResponse(
  body: unknown,
  rateCase: CrustRateWindowCase,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: rateCase.status,
    headers: {
      "content-type": "application/json",
      "x-credits-used": "0.030",
      ...headers,
      ...rateCase.headers,
    },
  });
}
