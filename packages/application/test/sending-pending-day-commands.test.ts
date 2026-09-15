import { describe, expect, it } from "vitest";
import { parsePendingSendingDayCommand } from "../src/sending-pending-day-commands.ts";

const id = "11100000-0000-4000-8000-000000000001";
const envelope = {
  schemaVersion: 1,
  outboxEventId: id,
  recordId: id,
  companyId: id,
  roleId: id,
  candidacyId: null,
  causationId: null,
  correlationId: id,
};

describe("pending sending day command boundary", () => {
  it.each(["launch", "join", "pause", "resume", "resume_sends"])(
    "preserves the stored %s intent",
    (transitionKind) => {
      expect(
        parsePendingSendingDayCommand({ transitionKind, envelope }),
      ).toEqual({ transitionKind, envelope });
    },
  );

  it.each(["outboxEventId", "correlationId", "roleId", "companyId"])(
    "requires the original %s scope",
    (field) => {
      expect(
        parsePendingSendingDayCommand({
          transitionKind: "resume",
          envelope: { ...envelope, [field]: null },
        }),
      ).toBeNull();
    },
  );

  it.each([
    null,
    {},
    { transitionKind: "authorize_day", envelope },
    {
      transitionKind: "resume",
      envelope: { ...envelope, recordId: "invalid" },
    },
    { transitionKind: "resume", envelope: { ...envelope, schemaVersion: 2 } },
  ])("refuses malformed or non-interactive intent", (value) => {
    expect(parsePendingSendingDayCommand(value)).toBeNull();
  });
});
