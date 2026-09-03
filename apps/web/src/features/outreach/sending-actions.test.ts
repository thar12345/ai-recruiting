// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  setupRoleSending: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/application", () => ({
  launchCampaign: vi.fn(),
  setupRoleSending: mocks.setupRoleSending,
}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));

vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { idleSendingMutationState } from "./sending-action-state";
import { setupRoleSendingAction } from "./sending-actions";

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000301";
const idempotencyKey = "00000000-0000-4000-8000-000000000401";
const database = Object.freeze({ close: mocks.close });

function inbox(overrides: Record<string, unknown> = {}) {
  return {
    firstName: "Sarah",
    lastName: "Chen",
    localPart: "sarah",
    signatureText: "Sarah Chen, Head of Talent",
    ...overrides,
  };
}

function setupForm(inboxes: readonly Record<string, unknown>[]): FormData {
  const form = new FormData();
  form.append("domainName", "warpcareers.com");
  form.append("idempotencyKey", idempotencyKey);
  form.append("inboxes", JSON.stringify(inboxes));
  form.append("roleId", roleId);
  return form;
}

describe("the setup sending action", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
    mocks.setupRoleSending.mockReset();
    mocks.setupRoleSending.mockResolvedValue({ ok: true, outcome: "set_up" });
  });

  it("passes both names through to the command trimmed", async () => {
    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox({ firstName: " Sarah ", lastName: "Chen " })]),
    );

    expect(result).toEqual({ code: "domain-ordered", status: "success" });
    expect(mocks.setupRoleSending).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        inboxes: [
          {
            firstName: "Sarah",
            lastName: "Chen",
            localPart: "sarah",
            signatureText: "Sarah Chen, Head of Talent",
          },
        ],
      }),
    );
  });

  // The sending provider refuses the whole order on a blank last name, so the
  // refusal names the row and the field rather than reading as a server fault.
  it("refuses a blank last name as a field error naming the row", async () => {
    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox(), inbox({ lastName: "   ", localPart: "priya" })]),
    );

    expect(result).toEqual({
      code: "invalid-inbox-fields",
      inboxFields: [{ field: "lastName", position: 2 }],
      status: "error",
    });
    expect(mocks.setupRoleSending).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a first name the mailbox could not store", async () => {
    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox({ firstName: "S".repeat(61) })]),
    );

    expect(result).toEqual({
      code: "invalid-inbox-fields",
      inboxFields: [{ field: "firstName", position: 1 }],
      status: "error",
    });
    expect(mocks.setupRoleSending).not.toHaveBeenCalled();
  });

  // A row that still carries the old single display name is a stale client,
  // not a mailbox; it is refused as a whole rather than mapped onto a field.
  it("refuses a mailbox row shaped for the old display name", async () => {
    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([
        {
          localPart: "sarah",
          senderDisplayName: "Sarah Chen",
          signatureText: "Sarah",
        },
      ]),
    );

    expect(result).toMatchObject({ status: "error" });
    expect(mocks.setupRoleSending).not.toHaveBeenCalled();
  });
});
