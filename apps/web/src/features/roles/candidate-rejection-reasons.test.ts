import { describe, expect, it } from "vitest";
import {
  parseRejectionReasons,
  rejectionReasonsMaximum,
  serializeRejectionReasons,
} from "./candidate-rejection-reasons";

const standard = {
  kind: "standard",
  code: "too_senior",
  catalogVersion: 1,
} as const;
const brain = {
  kind: "brain",
  itemId: "11111111-1111-4111-8111-111111111111",
  versionId: "22222222-2222-4222-8222-222222222222",
} as const;

describe("rejection reasons form field", () => {
  it("round-trips picks in pick order", () => {
    const picks = [brain, standard];
    expect(parseRejectionReasons(serializeRejectionReasons(picks))).toEqual(
      picks,
    );
    expect(parseRejectionReasons("[]")).toEqual([]);
  });

  it("allows as many picks as there are options and no more", () => {
    const many = Array.from(
      { length: rejectionReasonsMaximum },
      () => standard,
    );
    expect(parseRejectionReasons(JSON.stringify(many))).toHaveLength(
      rejectionReasonsMaximum,
    );
    expect(
      parseRejectionReasons(JSON.stringify([...many, standard])),
    ).toBeNull();
  });

  it.each([
    "",
    "not json",
    "{}",
    '"too_senior"',
    '[{"kind":"custom"}]',
    '[{"kind":"standard","code":"too_senior"}]',
    '[{"kind":"standard","code":"too_senior","catalogVersion":1,"note":"x"}]',
    '[{"kind":"brain","itemId":"a"}]',
    '[{"kind":"standard","code":"too_senior","catalogVersion":1.5}]',
  ])("refuses %j", (raw) => {
    expect(parseRejectionReasons(raw)).toBeNull();
  });
});
