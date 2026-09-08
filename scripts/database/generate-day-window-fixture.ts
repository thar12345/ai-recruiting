import { readFileSync, writeFileSync } from "node:fs";

import {
  dayWindowPolicy,
  dayWindowRefusalVectors,
  dayWindowSpanVectors,
  dayWindowVectors,
} from "../../packages/domain/test/sending/day-window-vectors.js";

/**
 * Render suite 44's day-window assertions from the vectors the domain tests
 * use, so the two implementations of Provena's sending day are checked against
 * one description rather than two lists that happen to agree.
 *
 * `--check` reports whether the checked suite still matches; the accompanying
 * test uses it, so editing a vector on either side alone fails.
 */
const suitePath = new URL(
  "../../supabase/tests/44_sending_policy_and_ledger.test.sql",
  import.meta.url,
);

const openMarker =
  "-- >>> generated from packages/domain/test/sending/day-window-vectors.ts";
const regenerateMarker =
  "-- >>> regenerate with: pnpm exec tsx scripts/database/generate-day-window-fixture.ts";
const closeMarker = "-- <<< end generated";

function weekdayArray(): string {
  return `'{${dayWindowPolicy.weekdays.join(",")}}'::smallint[]`;
}

export function renderDayWindowAssertions(): string {
  const lines: string[] = [openMarker, regenerateMarker];
  const { timeZone, windowStartMinute, windowEndMinute } = dayWindowPolicy;

  for (const vector of dayWindowVectors) {
    lines.push(
      "select ok(",
      `  (select window_start_at = '${vector.opensAt}'::timestamptz`,
      `     and window_end_at = '${vector.closesAt}'::timestamptz`,
      `   from private.sending_day_window(date '${vector.day}', '${timeZone}',`,
      `     ${windowStartMinute}, ${windowEndMinute}, ${weekdayArray()})),`,
      `  'SQL resolves ${vector.day} to the same instants the domain does'`,
      ");",
    );
  }

  // Every weekday the policy excludes is a known closed day rather than
  // missing evidence, so the bounds are null and nothing raises.
  lines.push(
    "select ok(",
    "  (select window_start_at is null and window_end_at is null",
    `   from private.sending_day_window(date '2026-09-12', '${timeZone}',`,
    `     ${windowStartMinute}, ${windowEndMinute}, ${weekdayArray()})),`,
    "  'a weekday the policy excludes resolves to a closed day, not an error'",
    ");",
  );

  for (const vector of dayWindowRefusalVectors) {
    lines.push(
      "select is(",
      `  private.sending_wall_time(date '${vector.day}', ${vector.minute}, '${timeZone}'),`,
      "  null::timestamptz,",
      `  '${vector.transition}, so it names no instant'`,
      ");",
    );
  }

  for (const vector of dayWindowSpanVectors) {
    lines.push(
      "select is(",
      "  (select extract(epoch from (window_end_at - window_start_at)) / 3600",
      `   from private.sending_day_window(date '${vector.day}', '${timeZone}',`,
      `     ${vector.startMinute}, ${vector.endMinute}, '{1,2,3,4,5,6,7}'::smallint[])),`,
      `  ${vector.hours}::numeric,`,
      `  'the ${vector.day} window spans ${vector.hours} hours of real time'`,
      ");",
    );
  }

  lines.push(closeMarker);
  return lines.join("\n");
}

function replaceRegion(suite: string, rendered: string): string {
  const start = suite.indexOf(openMarker);
  const end = suite.indexOf(closeMarker);
  if (start === -1 || end === -1) {
    throw new Error("Suite 44 is missing its generated region markers.");
  }
  return (
    suite.slice(0, start) + rendered + suite.slice(end + closeMarker.length)
  );
}

const suite = readFileSync(suitePath, "utf8");
const updated = replaceRegion(suite, renderDayWindowAssertions());

if (process.argv.includes("--check")) {
  if (updated === suite) {
    console.log("Suite 44 matches the checked day-window vectors.");
  } else {
    console.error(
      "Suite 44's generated day-window assertions are stale. Run:\n" +
        "  pnpm exec tsx scripts/database/generate-day-window-fixture.ts",
    );
    process.exitCode = 1;
  }
} else {
  writeFileSync(suitePath, updated);
  console.log("Suite 44 day-window assertions regenerated.");
}
