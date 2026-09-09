// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import { unavailableProfessionalSearch } from "@provena/application";

vi.mock("server-only", () => ({}));

import { createSourcingProfessionalSearchProvider } from "./sourcing-professional-search";

describe("sourcing professional Search production selection", () => {
  it("remains disabled until the account acceptance ticket activates it", () => {
    expect(createSourcingProfessionalSearchProvider()).toBe(
      unavailableProfessionalSearch,
    );
  });
});
