import {
  findPersonalDataMatches,
  findUnsafeEventValues,
  type PersonalDataMatch,
  type UnsafeValueFinding,
} from "@provena/domain";

/**
 * The canary fixtures and assertions.
 *
 * Every value here would match a detector if it reached an event payload, a log
 * record, or a trace attribute. Seeding a fixture with them and asserting the
 * guards stay quiet is what makes the PII invariant a test rather than a review
 * comment: a suite that inspected one hand-picked field would pass while a
 * sibling field leaked.
 */
export const syntheticPersonalData = Object.freeze({
  credential: "xoxb-0000000000-synthetic-slack-token",
  emailAddress: "synthetic.candidate@example.com",
  linkedInUrl: "https://www.linkedin.com/in/synthetic-person",
  messageBody:
    "Hi Dana, I am reaching out about a staff engineering role at Northwind.",
  phoneNumber: "+1 (415) 555-0139",
});

export const syntheticPersonalDataValues: readonly string[] = Object.freeze(
  Object.values(syntheticPersonalData),
);

export type PersonalDataLeak = Readonly<{
  kind: string;
  path: string;
  surface: "log_record" | "payload";
}>;

/**
 * Inspect a serializable value for personal data on both surfaces at once: the
 * structural allowlist that an event payload must satisfy, and the free-text
 * detectors that a log record must satisfy after serialization.
 */
export function findPersonalDataLeaks(
  value: unknown,
): readonly PersonalDataLeak[] {
  const structural: readonly UnsafeValueFinding[] =
    findUnsafeEventValues(value);
  const serialized = JSON.stringify(value) ?? "";
  const textual: readonly PersonalDataMatch[] =
    findPersonalDataMatches(serialized);

  return Object.freeze([
    ...structural.map(({ kind, path }) =>
      Object.freeze({ kind, path, surface: "payload" as const }),
    ),
    ...textual.map(({ index, kind }) =>
      Object.freeze({
        kind,
        path: `serialized[${String(index)}]`,
        surface: "log_record" as const,
      }),
    ),
  ]);
}

/**
 * Throw when a surface carries personal data. The message names paths and kinds
 * only — repeating the value would move the leak into the CI log.
 */
export function assertNoPersonalData(
  surfaceName: string,
  value: unknown,
): void {
  const leaks = findPersonalDataLeaks(value);
  if (leaks.length === 0) {
    return;
  }
  const described = leaks
    .map(({ kind, path, surface }) => `${surface}:${path} (${kind})`)
    .join(", ");
  throw new Error(`${surfaceName} carries personal data at ${described}`);
}
