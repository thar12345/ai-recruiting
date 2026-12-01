import path from "node:path";

import {
  type JudgeEvalBudget,
  judgeEvalCallWorstCaseUsd,
  type JudgeEvalKind,
} from "./judge-eval-core.js";

/**
 * What the two judge recorders share: the argument grammar, the scratch directory, and a gate that
 * puts every model call, not every case, under the run's USD cap. A case may take up to four calls,
 * so a cap checked only between cases would not bound the spend.
 */

export const judgeEvalScratchDirectoryName = ".provena-local-judge-eval";

export const judgeEvalEfforts = ["high", "low", "medium", "minimal"] as const;
export type JudgeEvalEffort = (typeof judgeEvalEfforts)[number];

export type JudgeRecorderArguments =
  | Readonly<{ mode: "preview" }>
  | Readonly<{
      commit: string;
      /** Set for a run that must never touch the fixture. */
      comparison: Readonly<{
        cases: readonly string[] | null;
        effort: JudgeEvalEffort | null;
        model: string | null;
        outPath: string;
      }> | null;
      mode: "record";
    }>
  | Readonly<{ message: string; mode: "usage" }>;

export type JudgeRecorderSpec = Readonly<{
  confirmFlag: string;
  kind: JudgeEvalKind;
  usage: string;
}>;

export function parseJudgeRecorderArguments(
  argv: readonly string[],
  scratchRoot: string,
  spec: JudgeRecorderSpec,
): JudgeRecorderArguments {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  if (args.length === 0 || (args.length === 1 && args[0] === "preview")) {
    return { mode: "preview" };
  }
  if (
    args[0] !== spec.confirmFlag ||
    args[1] === undefined ||
    args[1].startsWith("--")
  ) {
    return { message: spec.usage, mode: "usage" };
  }
  const commit = args[1];
  let model: string | null = null;
  let effort: JudgeEvalEffort | null = null;
  let outPath: string | null = null;
  let cases: readonly string[] | null = null;
  const rest = args.slice(2);
  const seen = new Set<string>();
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const value = rest[index + 1];
    if (
      (flag !== "--model" &&
        flag !== "--effort" &&
        flag !== "--cases" &&
        flag !== "--out") ||
      value === undefined ||
      value.startsWith("--") ||
      seen.has(flag)
    ) {
      return { message: spec.usage, mode: "usage" };
    }
    seen.add(flag);
    if (flag === "--model") {
      if (judgeEvalCallWorstCaseUsd(spec.kind, value) === null) {
        return {
          message: `Refusing --model ${value}: it has no dated price, so there is no cost bound to stop at.`,
          mode: "usage",
        };
      }
      model = value;
    } else if (flag === "--cases") {
      const ids = value.split(",");
      if (ids.some((id) => id === "") || new Set(ids).size !== ids.length) {
        return { message: spec.usage, mode: "usage" };
      }
      cases = ids;
    } else if (flag === "--effort") {
      if (!(judgeEvalEfforts as readonly string[]).includes(value)) {
        return { message: spec.usage, mode: "usage" };
      }
      effort = value as JudgeEvalEffort;
    } else {
      const resolved = path.resolve(value);
      const root = path.resolve(scratchRoot);
      if (!resolved.startsWith(`${root}${path.sep}`)) {
        return {
          message: `Refusing --out ${value}: results are written only under ${judgeEvalScratchDirectoryName}/, which the repository ignores.`,
          mode: "usage",
        };
      }
      outPath = resolved;
    }
  }
  if (outPath === null) {
    return (model ?? effort ?? cases) === null
      ? { commit, comparison: null, mode: "record" }
      : {
          message:
            "Refusing --model/--effort/--cases without --out: a run on another model or effort, or on a subset of cases, must never overwrite the fixture.",
          mode: "usage",
        };
  }
  return {
    commit,
    comparison: { cases, effort, model, outPath },
    mode: "record",
  };
}

/** Raised when the next call's worst case could pass the cap; the run stops and writes no fixture. */
export class JudgeEvalBudgetStop extends Error {
  constructor() {
    super("judge_eval_budget_stop");
  }
}

export type MeasuredCall = Readonly<{
  /** True for a provider-side failure worth one more try. */
  retryable: boolean;
  /** What the call cost, or null when it was paid for but not measured. */
  usd: number | null;
}>;

/**
 * Runs one call under the budget: it is refused before it starts when its worst case could pass
 * the cap, its measured cost is recorded, and a provider-side failure is retried once, under the
 * same check. There is no second retry.
 */
export async function callUnderBudget<T>(
  budget: JudgeEvalBudget,
  call: () => Promise<T>,
  measure: (outcome: T) => MeasuredCall,
): Promise<T> {
  let outcome: T | undefined;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!budget.canStartAnotherCall()) throw new JudgeEvalBudgetStop();
    outcome = await call();
    const measured = measure(outcome);
    budget.recordUsd(measured.usd);
    if (!measured.retryable) return outcome;
  }
  return outcome as T;
}
