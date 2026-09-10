export type StrategyFeedbackReviewActionState = Readonly<{
  code: string;
  status: "error" | "idle" | "success";
}>;

export const idleStrategyFeedbackReviewActionState: StrategyFeedbackReviewActionState =
  Object.freeze({ code: "", status: "idle" });
