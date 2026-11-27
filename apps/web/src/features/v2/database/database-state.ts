import type { SampleRefreshScenario } from "../sample-data/database";
import { databaseViews, type DatabaseView } from "./database-queries";

type SearchValue = string | readonly string[] | undefined;

/** The table `?view=` opens on. An unknown or missing slug shows Companies. */
export function parseDatabaseView(value: SearchValue): DatabaseView {
  return databaseViews.find((view) => view === value) ?? "companies";
}

/**
 * The refresh state `?state=` asks for, so a reviewer can reach the two states
 * a click cannot: `refresh-fails` (Refresh now fails every time) and
 * `refresh-running` (a scheduled refresh is already running).
 */
export function parseRefreshScenario(
  value: SearchValue,
): SampleRefreshScenario {
  if (value === "refresh-fails") return "fails";
  if (value === "refresh-running") return "scheduledRunning";
  return "completes";
}
