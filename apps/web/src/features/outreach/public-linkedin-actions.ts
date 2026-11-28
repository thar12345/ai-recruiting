"use server";
import "server-only";
import { createDatabase, type Database } from "@provena/database";
import { loadWebServerConfig } from "@provena/config/web-server";
import type { ClientLinkedInProviderObservation } from "@provena/application";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { heyReachConnectionAdapter } from "@/server/heyreach-connection";
import {
  clientMailboxTokenSchema,
  hashClientMailboxToken,
} from "./client-mailbox-token.server";
import type { PublicLinkedInActionState } from "./client-linkedin-view";

const base = {
  token: clientMailboxTokenSchema,
  attemptId: z.union([z.literal(""), z.uuid()]),
  lockVersion: z
    .string()
    .regex(/^(?:0|[1-9][0-9]{0,8})$/u)
    .transform(Number),
};
const schema = z.discriminatedUnion("operation", [
  z
    .object({
      ...base,
      operation: z.literal("connect"),
      username: z.email().max(320),
      password: z.string().min(1).max(4096),
    })
    .strict(),
  z
    .object({
      ...base,
      operation: z.literal("pin"),
      pin: z.string().regex(/^[0-9]{4,12}$/u),
    })
    .strict(),
  z.object({ ...base, operation: z.enum(["poll", "reconnect"]) }).strict(),
]);

export async function requestPublicLinkedInAction(
  _previous: PublicLinkedInActionState,
  form: FormData,
): Promise<PublicLinkedInActionState> {
  const entries = [...form.entries()].filter(
    ([key]) => !key.startsWith("$ACTION_"),
  );
  if (new Set(entries.map(([key]) => key)).size !== entries.length)
    return { status: "unavailable" };
  const parsed = schema.safeParse(Object.fromEntries(entries));
  if (!parsed.success) return { status: "unavailable" };
  const input = parsed.data;
  let database: Database | undefined;
  try {
    const config = loadWebServerConfig();
    if (input.operation !== "poll" && !config.heyReachConnectionEnabled)
      return { status: "unavailable" };
    database = createDatabase(config.databaseUrl, { runtime: "web" });
    const claim = await database.claimClientLinkedInAttempt({
      tokenHash: hashClientMailboxToken(input.token),
      operation: input.operation,
      expectedAttemptId: input.attemptId || null,
      expectedLockVersion: input.lockVersion,
    });
    if (claim.outcome !== "claimed") return { status: "unavailable" };
    const adapter = heyReachConnectionAdapter(
      claim.providerWorkspaceId,
      input.operation !== "poll",
    );
    let observation: ClientLinkedInProviderObservation = {
      status: "unknown",
      failureCode: "outcome_unknown",
    };
    if (input.operation === "poll" && claim.providerAccountId !== null) {
      const result = await adapter.observe({
        providerAccountId: claim.providerAccountId,
      });
      if (
        result.outcome === "observed" &&
        result.observation.status === "connected" &&
        result.observation.profile
      ) {
        observation = {
          status: "connected",
          providerAccountId: result.observation.providerAccountId,
          ...result.observation.profile,
        };
      } else if (
        result.outcome === "observed" &&
        result.observation.status === "disconnected"
      )
        observation = {
          status: "disconnected",
          providerAccountId: result.observation.providerAccountId,
        };
    } else {
      const result =
        input.operation === "connect"
          ? await adapter.connect({
              username: input.username,
              password: input.password,
              proxyCountryCode: claim.proxyCountryCode,
            })
          : claim.providerAccountId === null
            ? null
            : input.operation === "pin"
              ? await adapter.submitPin({
                  providerAccountId: claim.providerAccountId,
                  pin: input.pin,
                })
              : await adapter.reconnect({
                  providerAccountId: claim.providerAccountId,
                });
      if (result?.outcome === "accepted" && result.providerAccountId !== null)
        observation = {
          status: "connecting",
          providerAccountId: result.providerAccountId,
        };
      if (
        result?.outcome === "rejected" &&
        input.operation === "pin" &&
        result.errorCode === "state_conflict"
      )
        observation = { status: "unknown", failureCode: "challenge_expired" };
      else if (result?.outcome === "rejected")
        observation = {
          status: "rejected",
          failureCode: "provider_unavailable",
        };
    }
    const settled = await database.settleClientLinkedInAttempt({
      attemptId: claim.attemptId,
      claimToken: claim.claimToken,
      generation: claim.generation,
      observation,
    });
    if (settled.outcome !== "settled") return { status: "unavailable" };
    try {
      revalidatePath(`/connect/linkedin/${input.token}`);
    } catch {
      /* Stored status remains authoritative. */
    }
    const latest = await database.loadClientLinkedInInvitation(
      hashClientMailboxToken(input.token),
    );
    return latest.outcome === "loaded"
      ? {
          status: "pending",
          connectionStatus: latest.status,
          view: latest,
          notice:
            observation.status === "unknown" &&
            observation.failureCode === "challenge_expired"
              ? "pin_not_pending"
              : null,
        }
      : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
