export type StrategyExpansionActionState = Readonly<{
  code: string;
  status: "error" | "idle" | "success";
}>;

export const idleStrategyExpansionActionState: StrategyExpansionActionState =
  Object.freeze({ code: "", status: "idle" });
