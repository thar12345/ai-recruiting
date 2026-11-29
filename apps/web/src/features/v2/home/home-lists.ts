import type { Route } from "next";

import type { HomeAlert, HomeDueTask } from "../sample-data/home";
import { sampleCompanies, sampleRoles } from "../sample-data/shared";
import { v2Href, v2Routes } from "../shell/routes";

/** Overdue tasks first; tasks that are equally urgent keep their order. */
export function sortDueTasks(
  tasks: readonly HomeDueTask[],
): readonly HomeDueTask[] {
  return [
    ...tasks.filter((task) => task.due === "overdue"),
    ...tasks.filter((task) => task.due !== "overdue"),
  ];
}

const severityOrder = ["error", "warning", "info"] as const;

/** Errors first, then warnings, then info; equal severities keep their order. */
export function sortAlerts(alerts: readonly HomeAlert[]): readonly HomeAlert[] {
  return severityOrder.flatMap((severity) =>
    alerts.filter((alert) => alert.severity === severity),
  );
}

function focusOfRole(roleId: string) {
  const role = sampleRoles.find(({ id }) => id === roleId);
  const company = sampleCompanies.find(({ id }) => id === role?.companyId);

  if (role === undefined || company === undefined) {
    throw new Error(`No sample role ${roleId}`);
  }

  return { company: company.id, role: role.id };
}

/** The screen a task is about, opened on its company and role. */
export function homeTaskHref(task: HomeDueTask): Route {
  const focus = focusOfRole(task.roleId);

  switch (task.kind) {
    case "chaseDecision":
    case "chaseBooking":
      return v2Href(v2Routes.candidates, focus);
    case "approveTemplate":
      return v2Href(v2Routes.outreach, focus);
    case "reviewBrief":
      return v2Href(v2Routes.sourcing, { ...focus, view: "learnings" });
  }
}

/** The screen an alert is about, opened on its company and role. */
export function homeAlertHref(alert: HomeAlert): Route {
  switch (alert.kind) {
    case "connectorDisconnected":
      return v2Href(v2Routes.mcp, { company: alert.companyId });
    case "enrichmentFailed":
      return v2Href(v2Routes.candidates, focusOfRole(alert.roleId));
    case "sourcingPaused":
      return v2Href(v2Routes.sourcing, focusOfRole(alert.roleId));
    case "bounceRising":
      return v2Href(v2Routes.settings, { view: "sending" });
    case "talentSignal":
      return v2Href(v2Routes.sourcing, {
        ...focusOfRole(alert.roleId),
        view: "targets",
      });
  }
}
