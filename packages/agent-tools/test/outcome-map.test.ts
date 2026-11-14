import { describe, expect, it } from "vitest";

import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../src/index.js";

type Result =
  | Readonly<{ ok: true }>
  | Readonly<{ error: { code: "first_code" | "second_code" }; ok: false }>;

const complete = {
  first_code: { code: "not_found", status: "refused" },
  second_code: { retryable: true, status: "unavailable" },
} as const satisfies Record<CommandErrorCode<Result>, ToolFailure>;

describe("command outcome mapping", () => {
  it("keeps the command's code as the reason", () => {
    expect(failureResult(complete, "first_code")).toEqual({
      code: "not_found",
      reason: "first_code",
      status: "refused",
    });
    expect(failureResult(complete, "second_code")).toEqual({
      reason: "second_code",
      retryable: true,
      status: "unavailable",
    });
  });

  it("fails to compile when a command code has no mapping", () => {
    const table = {
      first_code: { code: "not_found", status: "refused" },
    } as const;
    // @ts-expect-error second_code is not mapped
    const incomplete = table satisfies Record<
      CommandErrorCode<Result>,
      ToolFailure
    >;

    expect(Object.keys(incomplete)).toEqual(["first_code"]);
  });
});
