import { z } from "zod";

export const APP_ENV_VALUES = [
  "local",
  "test",
  "staging",
  "production",
] as const;

export const appEnvSchema = z.enum(APP_ENV_VALUES);
export type AppEnv = z.infer<typeof appEnvSchema>;

export type Environment = Readonly<Record<string, string | undefined>>;

export const nonEmptyStringSchema = z.string().trim().min(1);

export const optionalStringSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  nonEmptyStringSchema.optional(),
);

export function isHosted(appEnv: AppEnv): boolean {
  return appEnv === "staging" || appEnv === "production";
}

export function parseAbsoluteUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function normalizedHostname(hostname: string): string {
  const lower = hostname.toLowerCase().replace(/[.]$/, "");
  if (lower.startsWith("[") && lower.endsWith("]")) {
    return lower.slice(1, -1);
  }
  return lower;
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = normalizedHostname(hostname);
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "::1"
  ) {
    return true;
  }

  const mappedIpv4 = /^::ffff:(\d{1,3}(?:[.]\d{1,3}){3})$/.exec(
    normalized,
  )?.[1];
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (mappedHex !== null) {
    const high = Number.parseInt(mappedHex[1] ?? "", 16);
    return Number.isFinite(high) && high >> 8 === 127;
  }

  const ipv4 = mappedIpv4 ?? normalized;
  const octets = ipv4.split(".");
  if (octets.length !== 4 || octets.some((octet) => !/^\d{1,3}$/.test(octet))) {
    return false;
  }

  const numericOctets = octets.map(Number);
  return (
    numericOctets.every((octet) => octet >= 0 && octet <= 255) &&
    numericOctets[0] === 127
  );
}

export function freezeDefined<T extends Record<string, unknown>>(
  value: T,
): Readonly<T> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(value).filter(([, entry]) => entry !== undefined),
    ),
  ) as Readonly<T>;
}
