import { describe, expect, it, vi } from "vitest";
import { createCompany } from "../src/company-creation.ts";
const id = "00000000-0000-4000-8000-000000000101";
const command = {
  actorMemberId: id,
  actorAuthUserId: id,
  correlationId: id,
  idempotencyKey: id,
  name: "  Acme  Labs  ",
  primaryDomain: " ACME.EXAMPLE ",
  trainingUse: "denied",
};
describe("standalone Company creation", () => {
  it("uses the same normalized identity and explicit training choice as inline intake", async () => {
    const port = {
      createCompany: vi
        .fn()
        .mockResolvedValue({ outcome: "company_already_exists" }),
    };
    await createCompany(port, command);
    expect(port.createCompany).toHaveBeenCalledExactlyOnceWith({
      ...command,
      name: "Acme Labs",
      primaryDomain: "acme.example",
    });
  });
  it.each([
    { name: " " },
    { primaryDomain: "https://acme.example/path" },
    { primaryDomain: "127.0.0.1" },
    { trainingUse: undefined },
    { actorMemberId: "not-an-id" },
  ])(
    "refuses invalid identity or request fields before writing: %j",
    async (invalid) => {
      const port = { createCompany: vi.fn() };
      expect(await createCompany(port, { ...command, ...invalid })).toEqual({
        outcome: "invalid_request",
      });
      expect(port.createCompany).not.toHaveBeenCalled();
    },
  );
  it("allows a blank optional domain without treating it as a URL", async () => {
    const port = {
      createCompany: vi.fn().mockResolvedValue({ outcome: "company_inactive" }),
    };
    expect(
      await createCompany(port, { ...command, primaryDomain: " " }),
    ).toEqual({ outcome: "company_inactive" });
    expect(port.createCompany).toHaveBeenCalledWith(
      expect.objectContaining({ primaryDomain: null }),
    );
  });
});
