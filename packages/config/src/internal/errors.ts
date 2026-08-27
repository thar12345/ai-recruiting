import type { z } from "zod";

export interface ConfigIssue {
  readonly path: string;
  readonly message: string;
}

const ISSUE_MESSAGES: Partial<Record<z.core.$ZodIssueCode, string>> = {
  invalid_type: "is missing or has the wrong type",
  invalid_value: "has an unsupported value",
  too_big: "is too long",
  too_small: "is empty or too short",
  invalid_format: "has an invalid format",
  not_multiple_of: "has an invalid numeric value",
  unrecognized_keys: "contains unsupported keys",
  invalid_union: "has an unsupported value",
  invalid_key: "has an invalid key",
  invalid_element: "contains an invalid element",
};

export class ConfigValidationError extends Error {
  readonly scope: string;
  readonly issues: readonly ConfigIssue[];

  constructor(scope: string, issues: readonly ConfigIssue[]) {
    const summary = issues
      .map(({ path, message }) => `${path} ${message}`)
      .join("; ");

    super(`Invalid ${scope} configuration: ${summary}`);
    this.name = "ConfigValidationError";
    this.scope = scope;
    this.issues = Object.freeze([...issues]);
  }
}

export function issuesFromZod(error: z.ZodError): readonly ConfigIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join(".") : "environment",
    message: ISSUE_MESSAGES[issue.code] ?? "is invalid",
  }));
}

export function configIssue(path: string, message: string): ConfigIssue {
  return { path, message };
}

export function throwForIssues(
  scope: string,
  issues: readonly ConfigIssue[],
): void {
  if (issues.length > 0) {
    throw new ConfigValidationError(scope, issues);
  }
}
