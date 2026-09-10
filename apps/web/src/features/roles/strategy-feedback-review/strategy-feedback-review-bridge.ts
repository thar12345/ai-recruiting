import type {
  StrategyFeedbackReviewCommandStore,
  StrategyFeedbackReviewReadStore,
} from "@provena/application";
import type { Database } from "@provena/database";

export type StrategyFeedbackReviewStore = StrategyFeedbackReviewCommandStore &
  StrategyFeedbackReviewReadStore;

/** Database exposes the protected A5-13 command/read ports directly. */
export function strategyFeedbackReviewStore(
  database: Database,
): StrategyFeedbackReviewStore {
  return database;
}
