import { describe, expect, it } from "vitest";

import {
  sourcingRunBatchSizeSchema,
  sourcingRunFailFunctionCodes,
  sourcingRunFailureCodes,
  sourcingRunLinkedInUrlPattern,
  sourcingRunNormalizedRowSchema,
} from "../src/index.js";

const checksum =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function baseRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    contentChecksum: checksum,
    currentCompanyName: "Ramp",
    currentTitle: "Founding Account Executive",
    firstName: "Jane",
    fullName: "Jane Doe",
    headline: "Sales @ Ramp",
    lastName: "Doe",
    linkedinUrl: "https://www.linkedin.com/in/jane-doe",
    photoUrl: null,
    profileJson: { headline: "Sales @ Ramp" },
    providerPersonId: "crust-123",
    providerRank: 1,
    ...overrides,
  };
}

describe("sourcing run normalized row contract", () => {
  it("accepts a fully populated row", () => {
    expect(sourcingRunNormalizedRowSchema.safeParse(baseRow()).success).toBe(
      true,
    );
  });

  it("accepts a row with only a LinkedIn identity", () => {
    const result = sourcingRunNormalizedRowSchema.safeParse(
      baseRow({ providerPersonId: null }),
    );
    expect(result.success).toBe(true);
  });

  it("accepts a row with only a provider person id", () => {
    const result = sourcingRunNormalizedRowSchema.safeParse(
      baseRow({ linkedinUrl: null }),
    );
    expect(result.success).toBe(true);
  });

  it("refuses a row with no identity at all", () => {
    const result = sourcingRunNormalizedRowSchema.safeParse(
      baseRow({ linkedinUrl: null, providerPersonId: null }),
    );
    expect(result.success).toBe(false);
  });

  it("refuses an empty full name", () => {
    expect(
      sourcingRunNormalizedRowSchema.safeParse(baseRow({ fullName: "" }))
        .success,
    ).toBe(false);
  });

  it("refuses a non-canonical LinkedIn URL", () => {
    for (const value of [
      "linkedin.com/in/jane-doe",
      "http://www.linkedin.com/in/jane-doe",
      "https://linkedin.com/in/jane-doe",
      "https://www.linkedin.com/pub/jane-doe",
    ]) {
      expect(
        sourcingRunNormalizedRowSchema.safeParse(
          baseRow({ linkedinUrl: value }),
        ).success,
      ).toBe(false);
    }
  });

  it("refuses a checksum that is not lowercase hex sha256", () => {
    expect(
      sourcingRunNormalizedRowSchema.safeParse(
        baseRow({ contentChecksum: "not-a-checksum" }),
      ).success,
    ).toBe(false);
  });

  it("refuses an unknown field", () => {
    expect(
      sourcingRunNormalizedRowSchema.safeParse(baseRow({ extra: "field" }))
        .success,
    ).toBe(false);
  });

  it("refuses a zero or negative provider rank", () => {
    expect(
      sourcingRunNormalizedRowSchema.safeParse(baseRow({ providerRank: 0 }))
        .success,
    ).toBe(false);
  });
});

describe("sourcingRunLinkedInUrlPattern", () => {
  it("matches the exact canonical shape the normalizer stores", () => {
    expect(
      sourcingRunLinkedInUrlPattern.test(
        "https://www.linkedin.com/in/jane-doe",
      ),
    ).toBe(true);
    expect(
      sourcingRunLinkedInUrlPattern.test("https://www.linkedin.com/in/"),
    ).toBe(false);
  });
});

describe("sourcingRunBatchSizeSchema", () => {
  it("accepts exactly the five supported sizes", () => {
    for (const size of [100, 200, 300, 400, 500]) {
      expect(sourcingRunBatchSizeSchema.safeParse(size).success).toBe(true);
    }
  });

  it("refuses any other size", () => {
    for (const size of [0, 50, 150, 600, 301]) {
      expect(sourcingRunBatchSizeSchema.safeParse(size).success).toBe(false);
    }
  });
});

describe("sourcingRunFailFunctionCodes", () => {
  it("excludes workflow_retries_exhausted, the dead-letter/lazy-recovery-only code", () => {
    expect(sourcingRunFailFunctionCodes).not.toContain(
      "workflow_retries_exhausted",
    );
    expect(sourcingRunFailureCodes).toContain("workflow_retries_exhausted");
    expect(sourcingRunFailFunctionCodes.length).toBe(
      sourcingRunFailureCodes.length - 1,
    );
  });
});
