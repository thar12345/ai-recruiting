import {
  autonomousSourcingReviewMetricsDefaultWindow,
  autonomousSourcingReviewMetricsSplits,
  autonomousSourcingReviewMetricsWindows,
  type AutonomousSourcingReviewMetricsSplit,
  type AutonomousSourcingReviewMetricsWindow,
} from "@provena/domain";
import { z } from "zod";

/** The window and split a Metrics page was asked for, in its address. */
export type AutonomousSourcingMetricsChoice = Readonly<{
  window: AutonomousSourcingReviewMetricsWindow;
  split: AutonomousSourcingReviewMetricsSplit;
}>;

export const defaultAutonomousSourcingMetricsChoice: AutonomousSourcingMetricsChoice =
  Object.freeze({
    split: "none",
    window: autonomousSourcingReviewMetricsDefaultWindow,
  });

const windowParameter = z.enum(
  autonomousSourcingReviewMetricsWindows.map(String) as [string, ...string[]],
);
const splitParameter = z.enum(autonomousSourcingReviewMetricsSplits);

/**
 * Reads `?window=` and `?split=`. A value that is missing, repeated or not one of the choices
 * falls back to the default for that parameter alone, so a mistyped address still shows a page.
 */
export function parseAutonomousSourcingMetricsChoice(
  searchParams: Readonly<Record<string, string | string[] | undefined>>,
): AutonomousSourcingMetricsChoice {
  const window = windowParameter.safeParse(searchParams.window);
  const split = splitParameter.safeParse(searchParams.split);
  return Object.freeze({
    split: split.success
      ? split.data
      : defaultAutonomousSourcingMetricsChoice.split,
    window: window.success
      ? window.data === "all"
        ? "all"
        : (Number(window.data) as 30 | 90 | 365)
      : defaultAutonomousSourcingMetricsChoice.window,
  });
}

/** The address of a Metrics page with the choice in it. */
export function autonomousSourcingMetricsHref(
  path: string,
  choice: AutonomousSourcingMetricsChoice,
): string {
  const parameters = new URLSearchParams({
    split: choice.split,
    window: String(choice.window),
  });
  return `${path}?${parameters.toString()}`;
}
