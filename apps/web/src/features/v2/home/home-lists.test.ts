// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  sampleHomeDashboard,
  type HomeAlert,
  type HomeDueTask,
} from "../sample-data/home";
import {
  homeAlertHref,
  homeTaskHref,
  sortAlerts,
  sortDueTasks,
} from "./home-lists";

function task(id: string, due: HomeDueTask["due"]): HomeDueTask {
  return { id, due, kind: "chaseDecision", roleId: "fe", businessDays: 1 };
}

function alert(id: string, severity: HomeAlert["severity"]): HomeAlert {
  return { id, severity, kind: "bounceRising", companyId: "northwind" };
}

describe("sortDueTasks", () => {
  it("puts overdue tasks first and keeps equal tasks in their order", () => {
    const sorted = sortDueTasks([
      task("a", "today"),
      task("b", "overdue"),
      task("c", "today"),
      task("d", "overdue"),
    ]);

    expect(sorted.map(({ id }) => id)).toEqual(["b", "d", "a", "c"]);
  });

  it("does not change its input", () => {
    const input = [task("a", "today"), task("b", "overdue")];

    sortDueTasks(input);

    expect(input.map(({ id }) => id)).toEqual(["a", "b"]);
  });
});

describe("sortAlerts", () => {
  it("puts errors before warnings before info, keeping equal ones in order", () => {
    const sorted = sortAlerts([
      alert("a", "info"),
      alert("b", "warning"),
      alert("c", "error"),
      alert("d", "info"),
      alert("e", "error"),
      alert("f", "warning"),
    ]);

    expect(sorted.map(({ id }) => id)).toEqual(["c", "e", "b", "f", "a", "d"]);
  });
});

describe("the sample dashboard's links", () => {
  it("opens each task on its company and role", () => {
    expect(sampleHomeDashboard.dueToday.map(homeTaskHref)).toEqual([
      "/v2/candidates?company=string&role=fe",
      "/v2/outreach?company=northwind&role=ae",
      "/v2/candidates?company=lumen&role=hod",
      "/v2/sourcing?company=string&role=fe&view=learnings",
    ]);
  });

  it("opens each alert on the screen it is about", () => {
    expect(sampleHomeDashboard.needsAttention.map(homeAlertHref)).toEqual([
      "/v2/mcp?company=lumen",
      "/v2/candidates?company=string&role=fe",
      "/v2/sourcing?company=string&role=pe",
      "/v2/settings?view=sending",
      "/v2/sourcing?company=string&role=fe&view=targets",
    ]);
  });

  it("sorts the sample rows the way the screen shows them", () => {
    expect(sortDueTasks(sampleHomeDashboard.dueToday)[0]).toMatchObject({
      due: "overdue",
    });
    expect(
      sortAlerts(sampleHomeDashboard.needsAttention).map(
        ({ severity }) => severity,
      ),
    ).toEqual(["error", "error", "warning", "warning", "info"]);
  });
});
