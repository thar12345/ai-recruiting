import { describe, expect, it, vi } from "vitest";
import type { SendingReleaseEffectAdmissionRequest } from "@provena/application";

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
});
