import type { ReusableCompanySendingDomain } from "@provena/application";

export type CompanySendingDomainsState =
  | Readonly<{
      status: "ready";
      roleLockVersion: string;
      domains: readonly ReusableCompanySendingDomain[];
    }>
  | Readonly<{
      status: "error";
      code: "forbidden" | "not-found" | "unavailable";
    }>;

export type ReuseCompanyDomainState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success" }>
  | Readonly<{
      status: "error";
      code:
        | "forbidden"
        | "not-found"
        | "domain-not-available"
        | "role-already-set-up"
        | "local-part-taken"
        | "conflict"
        | "invalid"
        | "unavailable";
    }>;

export const idleReuseCompanyDomainState = Object.freeze({
  status: "idle",
} as const);
