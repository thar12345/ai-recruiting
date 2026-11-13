import { sourcingRunFailureCodes } from "@provena/contracts";
import { describe, expect, it } from "vitest";

import en from "../../../messages/en.json";
import { sourcingRunFailureMessageKey } from "./sourcing-run-failure";

function read(path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (value, key) => (value as Record<string, unknown> | undefined)?.[key],
      en.Product.Role.sourcing,
    );
}

describe("sourcingRunFailureMessageKey", () => {
  it.each(sourcingRunFailureCodes)(
    "names a message that exists for %s",
    (code) => {
      const key = sourcingRunFailureMessageKey(code);
      expect(key).not.toBe("components.runStatus.failures.unknown");
      expect(typeof read(key)).toBe("string");
    },
  );

  it("reads a missing or unknown code as an unknown failure", () => {
    for (const code of [null, "", "boom", "toString", "__proto__"])
      expect(sourcingRunFailureMessageKey(code)).toBe(
        "components.runStatus.failures.unknown",
      );
    expect(typeof read("components.runStatus.failures.unknown")).toBe("string");
  });
});
