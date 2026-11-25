import "server-only";

import type {
  HeyReachLoginFailure,
  HeyReachLoginMutationResult,
  HeyReachLoginPort,
} from "@provena/application";
import { normalizeSuppressionLinkedInUrl } from "@provena/domain";
import { z } from "zod";

const accountIdSchema = z
  .union([
    z.number().int().positive().safe(),
    z
      .string()
      .regex(/^[1-9][0-9]{0,15}$/u)
      .refine((value) => Number.isSafeInteger(Number(value))),
  ])
  .transform(String);
const accountInputSchema = z
  .object({ providerAccountId: accountIdSchema })
  .strict();
const connectSchema = z
  .object({
    username: z.email().max(320),
    password: z.string().min(1).max(4096),
    proxyCountryCode: z.string().regex(/^[A-Z]{2}$/u),
  })
  .strict();
const pinSchema = accountInputSchema
  .extend({ pin: z.string().regex(/^[0-9]{4,12}$/u) })
  .strict();
const connectResultSchema = z.object({ linkedInAccountId: accountIdSchema });
const statusSchema = z.object({
  accountId: accountIdSchema,
  status: z.string().max(100),
  failureReason: z.string().max(1000).nullable().optional(),
  profile: z
    .object({
      fullName: z.string().max(500),
      email: z.string().max(320),
      profileUrl: z.url().max(2048),
    })
    .nullable(),
});
const maximumResponseBytes = 65536;

function errorCode(status: number): HeyReachLoginFailure {
  if (status === 401) return "authentication_failed";
  if (status === 403) return "entitlement_unavailable";
  if (status === 409) return "state_conflict";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_unavailable";
  return "invalid_request";
}

async function boundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("response_invalid");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > maximumResponseBytes) throw new Error("response_invalid");
      chunks.push(result.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export const unavailableHeyReachLogin: HeyReachLoginPort =
  Object.freeze<HeyReachLoginPort>({
    connect: async () => ({
      outcome: "rejected",
      errorCode: "configuration_unavailable",
    }),
    submitPin: async () => ({
      outcome: "rejected",
      errorCode: "configuration_unavailable",
    }),
    reconnect: async () => ({
      outcome: "rejected",
      errorCode: "configuration_unavailable",
    }),
    observe: async () => ({
      outcome: "unavailable",
      errorCode: "configuration_unavailable",
    }),
  });

export function createHeyReachLogin(
  options: Readonly<{ apiKey: string; fetchApi: typeof fetch }>,
): HeyReachLoginPort {
  if (!options.apiKey.trim()) return unavailableHeyReachLogin;
  const request = (path: string, body?: unknown) =>
    options.fetchApi(`https://api.heyreach.io/api/public/li_account/${path}`, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      cache: "no-store",
      headers: {
        "X-API-KEY": options.apiKey,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20000),
    });
  async function mutation(
    path: string,
    body: unknown,
    existingId: string | null,
  ): Promise<HeyReachLoginMutationResult> {
    try {
      const response = await request(path, body);
      if (!response.ok)
        return {
          outcome: response.status >= 500 ? "ambiguous" : "rejected",
          errorCode: errorCode(response.status),
        };
      if (path !== "Connect")
        return response.status === 204
          ? { outcome: "accepted", providerAccountId: existingId }
          : { outcome: "ambiguous", errorCode: "response_invalid" };
      const parsed = connectResultSchema.safeParse(await boundedJson(response));
      return parsed.success
        ? {
            outcome: "accepted",
            providerAccountId: parsed.data.linkedInAccountId,
          }
        : { outcome: "ambiguous", errorCode: "response_invalid" };
    } catch {
      return { outcome: "ambiguous", errorCode: "provider_unavailable" };
    }
  }
  return {
    async connect(input) {
      const parsed = connectSchema.safeParse(input);
      if (!parsed.success)
        return { outcome: "rejected", errorCode: "invalid_request" };
      return mutation(
        "Connect",
        {
          ...parsed.data,
          // HeyReach's GetProxyCountries lists lowercase codes and Connect
          // refuses "CA" as unsupported, so the ISO code is lowercased here.
          proxyCountryCode: parsed.data.proxyCountryCode.toLowerCase(),
          twoFactorAuthKey: "",
          inboxScrapeMode: "HeyReachOnly",
        },
        null,
      );
    },
    async submitPin(input) {
      const parsed = pinSchema.safeParse(input);
      if (!parsed.success)
        return { outcome: "rejected", errorCode: "invalid_request" };
      return mutation(
        "SubmitPin",
        {
          accountId: Number(parsed.data.providerAccountId),
          pin: parsed.data.pin,
        },
        parsed.data.providerAccountId,
      );
    },
    async reconnect(input) {
      const parsed = accountInputSchema.safeParse(input);
      if (!parsed.success)
        return { outcome: "rejected", errorCode: "invalid_request" };
      return mutation(
        "Reconnect",
        { accountId: Number(parsed.data.providerAccountId) },
        parsed.data.providerAccountId,
      );
    },
    async observe(input) {
      const account = accountInputSchema.safeParse(input);
      if (!account.success)
        return { outcome: "unavailable", errorCode: "invalid_request" };
      try {
        const response = await request(
          `GetAccountStatus/${account.data.providerAccountId}`,
        );
        if (!response.ok)
          return {
            outcome: "unavailable",
            errorCode: errorCode(response.status),
          };
        const parsed = statusSchema.safeParse(await boundedJson(response));
        if (
          !parsed.success ||
          parsed.data.accountId !== account.data.providerAccountId
        )
          return { outcome: "unavailable", errorCode: "response_invalid" };
        const normalizedProfile = parsed.data.profile
          ? normalizeSuppressionLinkedInUrl(parsed.data.profile.profileUrl)
          : null;
        if (parsed.data.profile && !normalizedProfile?.ok)
          return { outcome: "unavailable", errorCode: "response_invalid" };
        const profile =
          parsed.data.profile && normalizedProfile?.ok
            ? {
                ...parsed.data.profile,
                profileUrl: `https://www.${normalizedProfile.value.normalizedValue}/`,
              }
            : null;
        const status =
          // GetAccountStatus reports a usable account as "Connected"; the
          // HeyReach web app labels the same account "Available".
          parsed.data.status === "Connected"
            ? "connected"
            : parsed.data.status === "Disconnected"
              ? "disconnected"
              : "unknown";
        return {
          outcome: "observed",
          observation: {
            providerAccountId: parsed.data.accountId,
            status,
            profile,
          },
        };
      } catch {
        return { outcome: "unavailable", errorCode: "provider_unavailable" };
      }
    },
  };
}
