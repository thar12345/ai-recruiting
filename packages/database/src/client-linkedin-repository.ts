import type {
  ClientLinkedInPort,
  ClientLinkedInStatus,
  ClientLinkedInRefusal,
} from "@provena/application";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function row(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !(key in value))
  )
    throw new Error("Invalid LinkedIn connection result.");
  return value;
}
function result(value: unknown): Record<string, unknown> {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid LinkedIn connection response.");
  const payload = row(value[0], ["value"]).value;
  if (!isRecord(payload))
    throw new Error("Invalid LinkedIn connection payload.");
  return payload;
}
function text(value: unknown, maximum = 2048): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maximum)
    throw new Error("Invalid LinkedIn connection text.");
  return value;
}
function identifier(value: unknown): string {
  const parsed = text(value, 36);
  if (!uuidPattern.test(parsed))
    throw new Error("Invalid LinkedIn connection identity.");
  return parsed;
}
function tokenHash(value: unknown): string {
  const parsed = text(value, 64);
  if (!/^[a-f0-9]{64}$/u.test(parsed))
    throw new Error("Invalid invitation capability.");
  return parsed;
}
function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("Invalid LinkedIn connection revision.");
  return value;
}
function timestamp(value: unknown): string {
  const parsed = text(value, 100);
  if (!Number.isFinite(Date.parse(parsed)))
    throw new Error("Invalid LinkedIn connection timestamp.");
  return parsed;
}
function accountId(value: unknown): string {
  const parsed = text(value, 19);
  if (!/^[1-9][0-9]{0,18}$/u.test(parsed))
    throw new Error("Invalid LinkedIn account ID.");
  return parsed;
}
function profile(value: unknown): string {
  const parsed = text(value);
  if (!/^https:\/\/www\.linkedin\.com\/in\/[a-z0-9_-]+\/$/u.test(parsed))
    throw new Error("Invalid LinkedIn profile.");
  return parsed;
}
function isStatus(value: unknown): value is ClientLinkedInStatus {
  return (
    value === "pending" ||
    value === "connecting" ||
    value === "awaiting_pin" ||
    value === "verifying" ||
    value === "connected" ||
    value === "rejected" ||
    value === "unknown" ||
    value === "disconnected" ||
    value === "restricted" ||
    value === "revoked" ||
    value === "expired"
  );
}
function status(value: unknown): ClientLinkedInStatus {
  if (!isStatus(value)) throw new Error("Invalid LinkedIn connection status.");
  return value;
}
function isRefusal(value: unknown): value is ClientLinkedInRefusal {
  return (
    value === "actor_forbidden" ||
    value === "not_found" ||
    value === "invalid_request" ||
    value === "state_conflict" ||
    value === "idempotency_conflict" ||
    value === "workspace_unavailable"
  );
}
export function createClientLinkedInRepository(
  execute: Execute,
  createError: () => Error,
): ClientLinkedInPort {
  return {
    async commandClientLinkedInInvitation(actor, command) {
      try {
        const value = result(
          await execute`select private.command_client_linkedin_invitation(${identifier(actor.actorMemberId)}::uuid,${identifier(actor.actorAuthUserId)}::uuid,${JSON.stringify(command)}::jsonb) as value`,
        );
        if (isRefusal(value.outcome)) {
          row(value, ["outcome"]);
          return { outcome: value.outcome };
        }
        row(value, ["outcome", "invitationId", "lockVersion", "expiresAt"]);
        if (value.outcome !== "accepted")
          throw new Error("Invalid invitation outcome.");
        return {
          outcome: "accepted",
          invitationId: identifier(value.invitationId),
          lockVersion: revision(value.lockVersion),
          expiresAt: timestamp(value.expiresAt),
        };
      } catch {
        throw createError();
      }
    },
    async loadClientLinkedInInvitation(hash) {
      try {
        const value = result(
          await execute`select private.load_client_linkedin_invitation(${tokenHash(hash)}::text) as value`,
        );
        if (value.outcome === "unavailable") {
          row(value, ["outcome"]);
          return { outcome: "unavailable" };
        }
        row(value, [
          "outcome",
          "companyName",
          "roleTitle",
          "expectedProfileUrl",
          "expiresAt",
          "status",
          "attemptId",
          "canConnect",
          "canSubmitPin",
          "canReconnect",
          "lockVersion",
        ]);
        if (
          value.outcome !== "loaded" ||
          typeof value.canConnect !== "boolean" ||
          typeof value.canSubmitPin !== "boolean" ||
          typeof value.canReconnect !== "boolean"
        )
          throw new Error("Invalid invitation snapshot.");
        const connectionStatus = status(value.status);
        if (
          value.canConnect &&
          (!["pending", "rejected"].includes(connectionStatus) ||
            value.canSubmitPin ||
            value.canReconnect)
        )
          throw new Error("Inconsistent invitation capability.");
        return {
          outcome: "loaded",
          companyName: text(value.companyName, 200),
          roleTitle: text(value.roleTitle, 200),
          expectedProfileUrl: profile(value.expectedProfileUrl),
          expiresAt: timestamp(value.expiresAt),
          status: connectionStatus,
          attemptId:
            value.attemptId === null ? null : identifier(value.attemptId),
          canConnect: value.canConnect,
          canSubmitPin: value.canSubmitPin,
          canReconnect: value.canReconnect,
          lockVersion: revision(value.lockVersion),
        };
      } catch {
        throw createError();
      }
    },
    async loadClientLinkedInSetup(actor, scope) {
      try {
        const value = result(
          await execute`select private.load_client_linkedin_setup(${identifier(actor.actorMemberId)}::uuid,${identifier(actor.actorAuthUserId)}::uuid,${identifier(scope.companyId)}::uuid,${identifier(scope.roleId)}::uuid) as value`,
        );
        if (
          value.outcome === "actor_forbidden" ||
          value.outcome === "not_found"
        ) {
          row(value, ["outcome"]);
          return { outcome: value.outcome };
        }
        row(value, [
          "outcome",
          "roleSender",
          "invitations",
          "hasMore",
          "senders",
        ]);
        if (
          value.outcome !== "loaded" ||
          !Array.isArray(value.invitations) ||
          value.invitations.length > 21 ||
          typeof value.hasMore !== "boolean" ||
          value.hasMore !== value.invitations.length > 20 ||
          !Array.isArray(value.senders)
        )
          throw new Error("Invalid setup snapshot.");
        const roleSender =
          value.roleSender === null
            ? null
            : row(value.roleSender, [
                "senderAccountId",
                "senderTitle",
                "lockVersion",
              ]);
        return {
          outcome: "loaded",
          roleSender:
            roleSender === null
              ? null
              : {
                  senderAccountId: identifier(roleSender.senderAccountId),
                  senderTitle: text(roleSender.senderTitle, 200),
                  lockVersion: revision(roleSender.lockVersion),
                },
          invitations: value.invitations.slice(0, 20).map((item) => {
            const invitation = row(item, [
              "id",
              "expectedProfileUrl",
              "status",
              "expiresAt",
              "lockVersion",
            ]);
            return {
              id: identifier(invitation.id),
              expectedProfileUrl: profile(invitation.expectedProfileUrl),
              status: status(invitation.status),
              expiresAt: timestamp(invitation.expiresAt),
              lockVersion: revision(invitation.lockVersion),
            };
          }),
          hasMore: value.hasMore,
          senders: value.senders.map((item) => {
            const sender = row(item, [
              "id",
              "profileUrl",
              "fullName",
              "status",
              "verifiedAt",
              "ownerName",
            ]);
            if (
              sender.status !== "connected" &&
              sender.status !== "disconnected" &&
              sender.status !== "restricted" &&
              sender.status !== "unknown"
            )
              throw new Error("Invalid sender readiness.");
            return {
              id: identifier(sender.id),
              profileUrl: profile(sender.profileUrl),
              fullName: text(sender.fullName, 200),
              status: sender.status,
              verifiedAt: timestamp(sender.verifiedAt),
              ownerName:
                sender.ownerName === null ? null : text(sender.ownerName, 200),
            };
          }),
        };
      } catch {
        throw createError();
      }
    },
    async attachClientLinkedInSender(actor, command) {
      try {
        const value = result(
          await execute`select private.attach_client_linkedin_sender(${identifier(actor.actorMemberId)}::uuid,${identifier(actor.actorAuthUserId)}::uuid,${identifier(command.companyId)}::uuid,${identifier(command.roleId)}::uuid,${identifier(command.senderAccountId)}::uuid,${command.senderTitle}::text,${revision(command.expectedLockVersion)}::bigint,${command.idempotencyKey}::text,${identifier(command.correlationId)}::uuid) as value`,
        );
        if (isRefusal(value.outcome)) {
          row(value, ["outcome"]);
          return { outcome: value.outcome };
        }
        row(value, ["outcome", "senderAccountId", "lockVersion"]);
        if (value.outcome !== "accepted")
          throw new Error("Invalid assignment outcome.");
        return {
          outcome: "accepted",
          senderAccountId: identifier(value.senderAccountId),
          lockVersion: revision(value.lockVersion),
        };
      } catch {
        throw createError();
      }
    },
    async claimClientLinkedInAttempt(command) {
      try {
        const value = result(
          await execute`select private.claim_client_linkedin_attempt(${tokenHash(command.tokenHash)}::text,${command.operation}::text,${command.expectedAttemptId === null ? null : identifier(command.expectedAttemptId)}::uuid,${revision(command.expectedLockVersion)}::bigint) as value`,
        );
        if (
          value.outcome === "unavailable" ||
          value.outcome === "busy" ||
          value.outcome === "uncertain" ||
          value.outcome === "invalid_request"
        ) {
          row(value, ["outcome"]);
          return { outcome: value.outcome };
        }
        row(value, [
          "outcome",
          "attemptId",
          "claimToken",
          "generation",
          "operation",
          "providerConnectionId",
          "providerWorkspaceId",
          "proxyCountryCode",
          "providerAccountId",
          "expectedProfileUrl",
        ]);
        if (
          value.outcome !== "claimed" ||
          (value.operation !== "connect" &&
            value.operation !== "pin" &&
            value.operation !== "poll" &&
            value.operation !== "reconnect") ||
          typeof value.proxyCountryCode !== "string" ||
          !/^[A-Z]{2}$/u.test(value.proxyCountryCode)
        )
          throw new Error("Invalid attempt claim.");
        return {
          outcome: "claimed",
          attemptId: identifier(value.attemptId),
          claimToken: identifier(value.claimToken),
          generation: revision(value.generation),
          operation: value.operation,
          providerConnectionId: identifier(value.providerConnectionId),
          providerWorkspaceId: accountId(value.providerWorkspaceId),
          proxyCountryCode: value.proxyCountryCode,
          providerAccountId:
            value.providerAccountId === null
              ? null
              : accountId(value.providerAccountId),
          expectedProfileUrl: profile(value.expectedProfileUrl),
        };
      } catch {
        throw createError();
      }
    },
    async settleClientLinkedInAttempt(command) {
      try {
        const value = result(
          await execute`select private.settle_client_linkedin_attempt(${identifier(command.attemptId)}::uuid,${identifier(command.claimToken)}::uuid,${revision(command.generation)}::bigint,${JSON.stringify(command.observation)}::jsonb) as value`,
        );
        row(value, ["outcome"]);
        if (value.outcome !== "settled" && value.outcome !== "stale")
          throw new Error("Invalid settlement outcome.");
        return { outcome: value.outcome };
      } catch {
        throw createError();
      }
    },
  };
}

export function createLinkedInAccountHealthRepository(
  execute: Execute,
  createError: () => Error,
): import("@provena/application").LinkedInAccountHealthPort {
  return {
    async claimLinkedInAccountHealth(command) {
      try {
        if (
          !Number.isSafeInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > 10
        ) {
          throw new Error("Invalid health claim bound.");
        }
        const rows =
          await execute`select private.claim_linkedin_account_health(${accountId(command.providerWorkspaceId)}::text,${command.limit}::integer) as value`;
        if (!Array.isArray(rows) || rows.length !== 1)
          throw new Error("Invalid health claim response.");
        const claims = row(rows[0], ["value"]).value;
        if (!Array.isArray(claims) || claims.length > command.limit)
          throw new Error("Invalid health claim list.");
        return claims.map((item) => {
          const claim = row(item, [
            "senderAccountId",
            "companyId",
            "providerConnectionId",
            "providerWorkspaceId",
            "providerAccountId",
            "expectedProfileUrl",
            "claimToken",
            "generation",
          ]);
          if (revision(claim.generation) < 1)
            throw new Error("Invalid health generation.");
          return {
            senderAccountId: identifier(claim.senderAccountId),
            companyId: identifier(claim.companyId),
            providerConnectionId: identifier(claim.providerConnectionId),
            providerWorkspaceId: accountId(claim.providerWorkspaceId),
            providerAccountId: accountId(claim.providerAccountId),
            expectedProfileUrl: profile(claim.expectedProfileUrl),
            claimToken: identifier(claim.claimToken),
            generation: revision(claim.generation),
          };
        });
      } catch {
        throw createError();
      }
    },
    async settleLinkedInAccountHealth(command) {
      try {
        const rows =
          await execute`select private.settle_linkedin_account_health(${identifier(command.senderAccountId)}::uuid,${identifier(command.claimToken)}::uuid,${revision(command.generation)}::bigint,${command.status}::text,${command.profileUrl}::text) as value`;
        if (!Array.isArray(rows) || rows.length !== 1)
          throw new Error("Invalid health settlement response.");
        const outcome = row(rows[0], ["value"]).value;
        if (outcome !== "settled" && outcome !== "stale")
          throw new Error("Invalid health settlement.");
        return outcome;
      } catch {
        throw createError();
      }
    },
  };
}
