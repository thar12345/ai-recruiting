export type HeyReachLoginFailure =
  | "configuration_unavailable"
  | "invalid_request"
  | "authentication_failed"
  | "entitlement_unavailable"
  | "state_conflict"
  | "rate_limited"
  | "provider_unavailable"
  | "response_invalid";

export type HeyReachLoginMutationResult =
  | Readonly<{ outcome: "accepted"; providerAccountId: string | null }>
  | Readonly<{
      outcome: "rejected" | "ambiguous";
      errorCode: HeyReachLoginFailure;
    }>;

export type HeyReachAccountObservation = Readonly<{
  providerAccountId: string;
  status: "connected" | "disconnected" | "unknown";
  profile: Readonly<{
    profileUrl: string;
    fullName: string;
    email: string;
  }> | null;
}>;

/** Credentials cross this synchronous boundary only after durable admission.
 * Callers persist identifiers and sanitized outcomes, never the request body.
 */
export interface HeyReachLoginPort {
  connect(
    input: Readonly<{
      username: string;
      password: string;
      proxyCountryCode: string;
    }>,
  ): Promise<HeyReachLoginMutationResult>;
  submitPin(
    input: Readonly<{ providerAccountId: string; pin: string }>,
  ): Promise<HeyReachLoginMutationResult>;
  reconnect(
    input: Readonly<{ providerAccountId: string }>,
  ): Promise<HeyReachLoginMutationResult>;
  observe(
    input: Readonly<{ providerAccountId: string }>,
  ): Promise<
    | Readonly<{ outcome: "observed"; observation: HeyReachAccountObservation }>
    | Readonly<{ outcome: "unavailable"; errorCode: HeyReachLoginFailure }>
  >;
}
