import {
  autonomousSourcingPolicySettings,
  type AutonomousSourcingPolicySetting,
} from "@provena/domain";
import { z } from "zod";

/**
 * What an operator may ask of the autonomous sourcing policy: a reason, the version the operator read,
 * the Member who answers for the change, and the settings to change, keyed by column name. Money is in
 * integer millionths of a US dollar. A switch is a boolean and a date is `YYYY-MM-DD` or null.
 *
 * This reads the request's shape only. A key that is not a setting is refused here, but whether a value
 * is inside its limits is left to the database door, which holds the same limits as the domain
 * catalogue and answers with the setting, the code and the limits. The rules document is checked to be
 * an object here and in full there.
 */

export const autonomousSourcingPolicyReasonMaximum = 1_000;

export const autonomousSourcingPolicyRequestProblemCodes = [
  "actor_invalid",
  "changes_invalid",
  "expected_version_invalid",
  "reason_invalid",
] as const;
export type AutonomousSourcingPolicyRequestProblemCode =
  (typeof autonomousSourcingPolicyRequestProblemCodes)[number];

/** The ceiling of a Postgres integer, which the version number is. */
const versionMaximum = 2_147_483_647;

const reasonSchema = z
  .string()
  .max(autonomousSourcingPolicyReasonMaximum)
  .regex(/^\S(?:[\s\S]*\S)?$/u);

function shapeOf(setting: AutonomousSourcingPolicySetting): z.ZodType {
  switch (setting.kind) {
    case "integer":
      return z.int();
    case "switch":
      return z.boolean();
    case "date":
      return z.iso.date().nullable();
    case "rules":
      return z.record(z.string(), z.unknown());
  }
}

const settingShape: Record<string, z.ZodType> = Object.fromEntries(
  autonomousSourcingPolicySettings.map((setting) => [
    setting.key,
    shapeOf(setting),
  ]),
);

/** A non-empty set of settings keyed by column name, with no key the policy does not have. */
export const autonomousSourcingPolicyChangesSchema = z
  .strictObject(
    Object.fromEntries(
      Object.entries(settingShape).map(([key, schema]) => [
        key,
        schema.optional(),
      ]),
    ),
  )
  .refine((changes) => Object.keys(changes).length > 0);

export const autonomousSourcingPolicyChangeRequestSchema = z.strictObject({
  actorMemberId: z.uuid(),
  changes: autonomousSourcingPolicyChangesSchema,
  expectedVersion: z.int().min(1).max(versionMaximum),
  reason: reasonSchema,
});
export type AutonomousSourcingPolicyChangeRequest = z.infer<
  typeof autonomousSourcingPolicyChangeRequestSchema
>;

/** A reason the request was refused, named like the door names it. */
export type AutonomousSourcingPolicyRequestProblem = Readonly<{
  setting: string;
  code:
    | AutonomousSourcingPolicyRequestProblemCode
    | "invalid_rules"
    | "not_a_boolean"
    | "not_a_date"
    | "not_an_integer"
    | "unknown_setting";
}>;

export type AutonomousSourcingPolicyRequestResult =
  | Readonly<{ ok: true; request: AutonomousSourcingPolicyChangeRequest }>
  | Readonly<{
      ok: false;
      problems: readonly AutonomousSourcingPolicyRequestProblem[];
    }>;

function problemsOf(
  error: z.ZodError,
): readonly AutonomousSourcingPolicyRequestProblem[] {
  const problems: AutonomousSourcingPolicyRequestProblem[] = [];
  const add = (problem: AutonomousSourcingPolicyRequestProblem) => {
    if (
      !problems.some(
        (known) =>
          known.setting === problem.setting && known.code === problem.code,
      )
    ) {
      problems.push(problem);
    }
  };
  const namesASetting = error.issues.some(
    (issue) =>
      issue.path[0] === "changes" &&
      (typeof issue.path[1] === "string" || issue.code === "unrecognized_keys"),
  );
  for (const issue of error.issues) {
    const [head, key] = issue.path;
    if (head === "changes" && typeof key === "string") {
      const setting = autonomousSourcingPolicySettings.find(
        (candidate) => candidate.key === key,
      );
      add({
        setting: key,
        code:
          setting?.kind === "rules"
            ? "invalid_rules"
            : setting?.kind === "switch"
              ? "not_a_boolean"
              : setting?.kind === "date"
                ? "not_a_date"
                : "not_an_integer",
      });
    } else if (head === "changes" && issue.code === "unrecognized_keys") {
      for (const unknown of issue.keys) {
        add({ setting: unknown, code: "unknown_setting" });
      }
    } else if (head === "changes") {
      // An object whose every key is unknown parses to nothing, which must not also read as empty.
      if (!namesASetting) add({ setting: "changes", code: "changes_invalid" });
    } else if (head === "actorMemberId") {
      add({ setting: "actor", code: "actor_invalid" });
    } else if (head === "expectedVersion") {
      add({
        setting: "expected_version",
        code: "expected_version_invalid",
      });
    } else if (head === "reason") {
      add({ setting: "reason", code: "reason_invalid" });
    } else if (issue.code === "unrecognized_keys") {
      add({ setting: "request", code: "changes_invalid" });
    }
  }
  return Object.freeze(problems);
}

/** Reads a request, or names what is wrong with it without echoing any value. */
export function parseAutonomousSourcingPolicyChangeRequest(
  input: unknown,
): AutonomousSourcingPolicyRequestResult {
  const result = autonomousSourcingPolicyChangeRequestSchema.safeParse(input);
  if (result.success) return { ok: true, request: result.data };
  const problems = problemsOf(result.error);
  return {
    ok: false,
    problems:
      problems.length > 0
        ? problems
        : Object.freeze([{ setting: "request", code: "changes_invalid" }]),
  };
}
