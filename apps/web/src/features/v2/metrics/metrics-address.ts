import type { V2Focus } from "@/features/v2/kit/v2-focus-chips";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";

import { sampleCompanies, sampleRoles } from "../sample-data/shared";
import type { MetricsState } from "./metrics-figures";

type QueryValue = string | readonly string[] | undefined;

function single(value: QueryValue): string | undefined {
  return typeof value === "string" ? value : value?.[0];
}

/** The state `?state=` asks for. Anything else shows the sample figures. */
export function parseMetricsState(value: QueryValue): MetricsState {
  const state = single(value);

  return state === "outcome-unavailable" || state === "review-unavailable"
    ? state
    : "default";
}

/**
 * The company and role `?company=` and `?role=` name. A role names its company;
 * a role that belongs to another company is dropped, and unknown ids read as All.
 */
export function parseMetricsFocus(
  company: QueryValue,
  role: QueryValue,
): V2Focus {
  const companyId =
    sampleCompanies.find((candidate) => candidate.id === single(company))?.id ??
    null;
  const roleRecord = sampleRoles.find(
    (candidate) => candidate.id === single(role),
  );

  if (roleRecord === undefined) return { companyId, roleId: null };
  if (companyId !== null && roleRecord.companyId !== companyId) {
    return { companyId, roleId: null };
  }

  return { companyId: roleRecord.companyId, roleId: roleRecord.id };
}

/** The address for a focus, keeping the preview state the page was opened with. */
export function metricsAddress(focus: V2Focus, state: MetricsState): string {
  const href = v2Href(v2Routes.metrics, {
    company: focus.companyId ?? undefined,
    role: focus.roleId ?? undefined,
  });
  if (state === "default") return href;

  return `${href}${href.includes("?") ? "&" : "?"}state=${state}`;
}
