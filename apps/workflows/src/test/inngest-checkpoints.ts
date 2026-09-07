import { InngestTestEngine } from "@inngest/test";

/**
 * The installed TestRun auto-loop resumes after every parallel result and can
 * schedule an already-running branch twice. Drive the SDK's typed request entry
 * point and retain actual outputs explicitly. Only test scheduling is replaced.
 */
class SingleRequestEngine extends InngestTestEngine {
  request(options: InngestTestEngine.InlineOptions) {
    return this.individualExecution(options);
  }
}
type Checkpoint =
  | { kind: "planned"; steps: readonly { id: string; name: string }[] }
  | { kind: "step"; id: string; data: unknown; error: unknown }
  | { kind: "resolved"; data: unknown }
  | { kind: "rejected"; error: unknown };
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** The SDK's Checkpoint alias omits union-specific fields; check them at runtime. */
function checkpoint(value: unknown): Checkpoint {
  if (!record(value)) throw new Error("Missing synthetic SDK checkpoint.");
  if (value.type === "function-resolved")
    return { kind: "resolved", data: value.data };
  if (value.type === "function-rejected")
    return { kind: "rejected", error: value.error };
  if (
    value.type === "step-ran" &&
    record(value.step) &&
    typeof value.step.id === "string"
  )
    return {
      kind: "step",
      id: value.step.id,
      data: value.step.data,
      error: value.step.error,
    };
  if (value.type === "steps-found" && Array.isArray(value.steps)) {
    const steps = [];
    for (const step of value.steps) {
      if (
        !record(step) ||
        typeof step.id !== "string" ||
        typeof step.name !== "string"
      )
        throw new Error("Invalid synthetic SDK scheduled step.");
      steps.push({ id: step.id, name: step.name });
    }
    return { kind: "planned", steps };
  }
  throw new Error("Unexpected synthetic SDK checkpoint.");
}
export function inngestCheckpoints(options: InngestTestEngine.Options) {
  const completed: InngestTestEngine.MockedStep[] = [...(options.steps ?? [])];
  const request = async (targetStepId?: string) =>
    checkpoint(
      (
        await new SingleRequestEngine(options).request({
          steps: [...completed],
          disableImmediateExecution: true,
          ...(targetStepId === undefined ? {} : { targetStepId }),
        })
      ).result,
    );
  const execute = async (id: string) => {
    const output = await request(id);
    if (output.kind === "step" && !output.error) {
      completed.push({
        id: output.id,
        idIsHashed: true,
        handler: () => output.data,
      });
    }
    return output;
  };
  return {
    discover: () => request(),
    execute,
    async run() {
      for (let count = 0; count < 100; count++) {
        const output = await request();
        if (output.kind === "resolved")
          return { result: output.data, error: undefined };
        if (output.kind === "rejected")
          return { result: undefined, error: output.error };
        if (output.kind !== "planned")
          throw new Error("Unexpected synthetic SDK checkpoint.");
        const next = output.steps[0];
        if (!next) throw new Error("Missing synthetic SDK step.");
        const executed = await execute(next.id);
        if (executed.kind !== "step")
          throw new Error("Synthetic SDK step did not execute.");
        if (executed.error) return { result: undefined, error: executed.error };
      }
      throw new Error("Synthetic SDK checkpoint limit exceeded.");
    },
  };
}
