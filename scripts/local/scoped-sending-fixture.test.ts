import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { resolveSendingDayWindow } from "@provena/domain";

function fixtureTimeZones(): string[] {
  const fixture = readFileSync(
    new URL(
      "../../apps/workflows/testkit/scoped-sending-integration-fixture.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const clause =
    /set send_time_zone=\(select name from pg_catalog.pg_timezone_names\s+where name in \(([^)]+)\)/u.exec(
      fixture,
    )?.[1];
  assert.ok(clause);
  return [...clause.matchAll(/'([^']+)'/gu)].map((match) => {
    const zone = match[1];
    assert.ok(zone);
    return zone;
  });
}

test("scoped sending fixture keeps grant windows stable across daylight-saving boundaries", () => {
  for (const timeZone of fixtureTimeZones()) {
    for (const day of [
      "2026-11-01",
      "2026-03-08",
      "2027-11-07",
      "2027-03-14",
    ]) {
      const window = resolveSendingDayWindow(day, {
        dailyCap: 30,
        rampStart: 30,
        rampIncrement: 1,
        rampRestartDays: 1,
        timeZone,
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        windowStartMinute: 0,
        windowEndMinute: 1439,
      });
      assert.ok(window.status === "available" && window.value !== null);
      assert.equal(
        window.value.closesAt - window.value.opensAt,
        1439 * 60000,
        `${timeZone} keeps the synthetic window within the grant's one-day limit`,
      );
    }
  }
});

test("scoped sending fixture can select a daytime zone at every UTC hour", () => {
  const zones = fixtureTimeZones();
  for (let hour = 0; hour < 24; hour += 1) {
    const at = new Date(Date.UTC(2026, 9, 30, hour));
    assert.ok(
      zones.some((timeZone) => {
        const localHour = Number(
          new Intl.DateTimeFormat("en-US", {
            timeZone,
            hour: "2-digit",
            hourCycle: "h23",
          }).format(at),
        );
        return localHour >= 8 && localHour <= 16;
      }),
      `a daytime zone exists at UTC hour ${hour}`,
    );
  }
});
