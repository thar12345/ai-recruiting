import { describe, expect, it, vi } from "vitest";
import type { SendingReleaseEffectAdmissionRequest } from "@provena/application";

const warn = vi.hoisted(() => vi.fn());
vi.mock("../observability", () => ({ workflowsLogger: { warn } }));

import {
  bindSendingReleaseEffectAdmission,
  createSendingReleaseEffectAdmission,
} from "./sending-release-admission";

const request: SendingReleaseEffectAdmissionRequest = Object.freeze({
  operation: "leads_add",
  providerConnectionId: "00000000-0000-4000-8000-000000000001",
  controlRequestId: "00000000-0000-4000-8000-000000000002",
  effectSubjectId: "00000000-0000-4000-8000-000000000003",
  effectKey: "instantly_leads_add:00000000-0000-4000-8000-000000000002",
  ownerToken: "00000000-0000-4000-8000-000000000004",
  ownerGeneration: 2,
  effectToken: "00000000-0000-4000-8000-000000000005",
  effectGeneration: 1,
  correlationId: "00000000-0000-4000-8000-000000000006",
});

describe("sending release admission composition", () => {
  it.each([
    {
      instantlyProviderExecutionEnabled: false,
      sendingReleaseEnabled: true,
      instantlyApiKey: "private-test-key",
    },
    {
      instantlyProviderExecutionEnabled: true,
      sendingReleaseEnabled: false,
      instantlyApiKey: "private-test-key",
    },
    {
      instantlyProviderExecutionEnabled: true,
      sendingReleaseEnabled: true,
    },
  ])(
    "fails closed unless both gates and the credential exist",
    async (config) => {
      const port = createSendingReleaseEffectAdmission(config, {
        admitSendingReleaseEffect: vi.fn(),
      });
      await expect(port.admit(request)).resolves.toEqual({
        outcome: "unavailable",
      });
    },
  );

  it("fails closed when the database admission store is unavailable", async () => {
    const port = createSendingReleaseEffectAdmission(
      {
        instantlyProviderExecutionEnabled: true,
        sendingReleaseEnabled: true,
        instantlyApiKey: "private-test-key",
      },
      null,
    );

    await expect(port.admit(request)).resolves.toEqual({
      outcome: "unavailable",
    });
  });

  it.each([
    "prior_role_contact",
    "concurrent_outreach",
    "outcome_uncertain",
  ] as const)(
    "forwards credential-bound D14 denial %s without losing its policy reason",
    async (reason) => {
      const port = createSendingReleaseEffectAdmission(
        {
          instantlyProviderExecutionEnabled: true,
          sendingReleaseEnabled: true,
          instantlyApiKey: "private-test-key",
        },
        {
          admitSendingReleaseEffect: async () => ({
            outcome: "denied",
            reason,
          }),
        },
      );
      await expect(port.admit(request)).resolves.toEqual({
        outcome: "denied",
        reason,
      });
    },
  );

  it("binds the loaded credential by digest without exposing the raw value", async () => {
    const admitSendingReleaseEffect = vi.fn(async () => ({
      outcome: "admitted" as const,
      admissionId: "00000000-0000-4000-8000-000000000007",
    }));
    const port = createSendingReleaseEffectAdmission(
      {
        instantlyProviderExecutionEnabled: true,
        sendingReleaseEnabled: true,
        instantlyApiKey: "private-test-key",
      },
      { admitSendingReleaseEffect },
    );

    await expect(port.admit(request)).resolves.toEqual({
      outcome: "admitted",
      admissionId: "00000000-0000-4000-8000-000000000007",
    });
    expect(admitSendingReleaseEffect).toHaveBeenCalledWith({
      controlRequestId: request.controlRequestId,
      expectedClaimToken: request.ownerToken,
      expectedClaimGeneration: request.ownerGeneration,
      expectedEffectClaimToken: request.effectToken,
      expectedEffectClaimGeneration: request.effectGeneration,
      providerCredentialSha256:
        "sha256:93883450e504b26a6f1f77ed4d957ba588646096e67f7267357a1f056b30d029",
      correlationId: request.correlationId,
    });
    expect(JSON.stringify(port)).not.toContain("private-test-key");
    expect(Object.isFrozen(port)).toBe(true);
  });

  it.each(["activate", "leads_add", "lead_resume"] as const)(
    "binds the %s effect to its durable control claim",
    async (operation) => {
      const admitSendingReleaseEffect = vi.fn(async () => ({
        outcome: "admitted" as const,
        admissionId: "00000000-0000-4000-8000-000000000007",
      }));
      const port = createSendingReleaseEffectAdmission(
        {
          instantlyProviderExecutionEnabled: true,
          sendingReleaseEnabled: true,
          instantlyApiKey: "private-test-key",
        },
        { admitSendingReleaseEffect },
      );

      await port.admit({ ...request, operation });

      expect(admitSendingReleaseEffect).toHaveBeenCalledWith({
        controlRequestId: request.controlRequestId,
        expectedClaimToken: request.ownerToken,
        expectedClaimGeneration: request.ownerGeneration,
        expectedEffectClaimToken: request.effectToken,
        expectedEffectClaimGeneration: request.effectGeneration,
        providerCredentialSha256:
          "sha256:93883450e504b26a6f1f77ed4d957ba588646096e67f7267357a1f056b30d029",
        correlationId: request.correlationId,
      });
    },
  );

  it("decorates a store without mutating it or rebinding its methods", async () => {
    const target = {
      marker: "target",
      readMarker() {
        return this.marker;
      },
    };
    const admit = vi.fn(async () => ({ outcome: "unavailable" as const }));
    const decorated = bindSendingReleaseEffectAdmission(target, { admit });

    expect(decorated.readMarker()).toBe("target");
    await expect(decorated.admit(request)).resolves.toEqual({
      outcome: "unavailable",
    });
    expect(admit).toHaveBeenCalledWith(request);
    expect(target).not.toHaveProperty("admit");
  });

  it("replaces the unavailable admission on a frozen database port", async () => {
    const unavailable = vi.fn(async () => ({
      outcome: "unavailable" as const,
    }));
    const target = Object.freeze({ admit: unavailable });
    const admit = vi.fn(async () => ({
      outcome: "admitted" as const,
      admissionId: request.effectSubjectId,
    }));
    const decorated = bindSendingReleaseEffectAdmission(target, {
      admissionPolicy: "scoped_acceptance_v1",
      admit,
    });
    await expect(decorated.admit(request)).resolves.toEqual({
      outcome: "admitted",
      admissionId: request.effectSubjectId,
    });
    expect(decorated.admissionPolicy).toBe("scoped_acceptance_v1");
    expect(unavailable).not.toHaveBeenCalled();
    expect(target.admit).toBe(unavailable);
  });
});

it("selects scoped admission without capability fallback and refuses lead resume", async () => {
  const general = vi.fn(async () => ({ outcome: "admitted" as const }));
  const scoped = vi.fn(async () => ({
    outcome: "admitted" as const,
    validUntil: 2000000000000,
  }));
  const port = createSendingReleaseEffectAdmission(
    {
      instantlyProviderExecutionEnabled: true,
      sendingReleaseEnabled: true,
      instantlyApiKey: "private-test-key",
      sendingScopedAcceptance: { grantId: request.effectSubjectId },
    },
    { admitSendingReleaseEffect: general, admitScopedSendingControl: scoped },
  );
  await expect(
    port.admit({ ...request, operation: "create" }),
  ).resolves.toMatchObject({ outcome: "admitted" });
  expect(scoped).toHaveBeenCalledWith(
    expect.objectContaining({ grantId: request.effectSubjectId }),
  );
  await expect(
    port.admit({ ...request, operation: "lead_resume" }),
  ).resolves.toEqual({ outcome: "unavailable" });
  expect(scoped).toHaveBeenCalledTimes(1);
  expect(general).not.toHaveBeenCalled();
});
it("keeps scoped inactive operations gated when release permission is off", async () => {
  const general = vi.fn();
  const scoped = vi.fn();
  const port = createSendingReleaseEffectAdmission(
    {
      instantlyProviderExecutionEnabled: true,
      sendingReleaseEnabled: false,
      instantlyApiKey: "private-test-key",
      sendingScopedAcceptance: { grantId: request.effectSubjectId },
    },
    { admitSendingReleaseEffect: general, admitScopedSendingControl: scoped },
  );
  expect(port.admissionPolicy).toBe("scoped_acceptance_v1");
  await expect(
    port.admit({ ...request, operation: "create" }),
  ).resolves.toEqual({ outcome: "unavailable" });
  expect(general).not.toHaveBeenCalled();
  expect(scoped).not.toHaveBeenCalled();
});
it.each([
  ["fresh", undefined],
  ["scoped", { grantId: request.effectSubjectId }],
] as const)(
  "logs a %s admission timeout without identifiers and logs nothing for a refusal",
  async (_policy, sendingScopedAcceptance) => {
    const timedOut = vi.fn(async () => ({
      outcome: "unavailable" as const,
      cause: "database_timeout" as const,
    }));
    const port = createSendingReleaseEffectAdmission(
      {
        instantlyProviderExecutionEnabled: true,
        sendingReleaseEnabled: true,
        instantlyApiKey: "private-test-key",
        ...(sendingScopedAcceptance === undefined
          ? {}
          : { sendingScopedAcceptance }),
      },
      {
        admitSendingReleaseEffect: timedOut,
        admitScopedSendingControl: timedOut,
      },
    );
    await expect(
      port.admit({ ...request, operation: "activate" }),
    ).resolves.toEqual({ outcome: "unavailable", cause: "database_timeout" });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      {
        operation: "activate",
        elapsed_ms: expect.any(Number),
        reason_code: "release_authority_timeout",
      },
      "sending_release_admission_timed_out",
    );
    const logged = JSON.stringify(warn.mock.calls);
    for (const value of Object.values(request))
      if (typeof value === "string" && value.length > 20)
        expect(logged).not.toContain(value);

    timedOut.mockResolvedValueOnce({
      outcome: "denied",
      reason: "prior_role_contact",
    } as never);
    await port.admit({ ...request, operation: "activate" });
    expect(warn).toHaveBeenCalledOnce();
  },
);
