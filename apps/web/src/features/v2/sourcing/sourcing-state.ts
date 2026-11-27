import {
  sampleSourcingByRole,
  type SampleExclusion,
  type SampleMonthlyCapUsd,
  type SamplePause,
  type SamplePersona,
  type SampleRoleSourcing,
  type SampleSourcingResult,
  type SampleTarget,
  type SourcingReading,
  type SourcingRejectReason,
  type SourcingVerdict,
  type SourcingView,
} from "../sample-data/sourcing";
import type { SampleRoleId } from "../sample-data/shared";

export const minWeeklyApprovalTarget = 1;
export const maxWeeklyApprovalTarget = 50;
const maxDwellMs = 60 * 60 * 1000;

/** The only pauses the repository lets a Member resume; the rest clear alone. */
const resumablePauses: readonly SamplePause["reason"][] = [
  "queue_full",
  "low_approval",
];

/** The shape of the repository's review command, kept here as client state. */
export type SourcingDecision = {
  decidedAt: number;
  dwellMs: number;
  judgementShown: {
    checks: readonly { mustHave: string; reading: SourcingReading }[];
    verdict: SourcingVerdict;
  };
  note: string;
  outcome: "approved" | "rejected";
  quickPicks: readonly SourcingRejectReason[];
  resultId: string;
};

export type RoleSourcingState = {
  decisions: readonly SourcingDecision[];
  enabled: boolean;
  exclusions: readonly SampleExclusion[];
  monthlyCapUsd: SampleMonthlyCapUsd;
  nextId: number;
  pause: SamplePause | null;
  personas: readonly SamplePersona[];
  queue: readonly SampleSourcingResult[];
  retriedViews: readonly SourcingView[];
  roleId: SampleRoleId;
  suggestionOutcome: "accepted" | "dismissed" | null;
  targets: readonly SampleTarget[];
  weeklyApprovalTarget: number;
};

export type SourcingState = Readonly<Record<SampleRoleId, RoleSourcingState>>;

export type DecideInput = {
  note: string;
  nowMs: number;
  outcome: "approved" | "rejected";
  quickPicks: readonly SourcingRejectReason[];
  resultId: string;
  shownAtMs: number;
};

export type PersonaFields = {
  locations: readonly string[];
  rationale: string;
  titles: readonly string[];
};

export type SourcingAction = { roleId: SampleRoleId } & (
  | { type: "decide"; input: DecideInput }
  | { type: "undo"; resultId: string }
  | { type: "resume" }
  | { type: "setEnabled"; enabled: boolean }
  | { type: "setCap"; monthlyCapUsd: SampleMonthlyCapUsd }
  | { type: "setTarget"; value: number }
  | { type: "pinTarget"; targetId: string }
  | { type: "removeTarget"; targetId: string }
  | { type: "addTarget"; company: string; reason: string }
  | { type: "addExclusion"; company: string; note: string }
  | {
      type: "savePersona";
      editor: string;
      fields: PersonaFields;
      personaId: string;
    }
  | { type: "resolveSuggestion"; outcome: "accepted" | "dismissed" }
  | { type: "retryView"; view: SourcingView }
);

function createRoleState(sample: SampleRoleSourcing): RoleSourcingState {
  return {
    roleId: sample.roleId,
    enabled: sample.enabled,
    pause: sample.pause,
    monthlyCapUsd: sample.monthlyCapUsd,
    weeklyApprovalTarget: sample.weeklyApprovalTarget,
    queue: sample.queue,
    decisions: [],
    personas: sample.personas,
    targets: sample.targets,
    exclusions: sample.exclusions,
    suggestionOutcome: null,
    retriedViews: [],
    nextId: 1,
  };
}

export function createInitialSourcingState(
  samples: Readonly<
    Record<SampleRoleId, SampleRoleSourcing>
  > = sampleSourcingByRole,
): SourcingState {
  return {
    fe: createRoleState(samples.fe),
    pe: createRoleState(samples.pe),
    ae: createRoleState(samples.ae),
    hod: createRoleState(samples.hod),
  };
}

const verdictOrder: Readonly<Record<SourcingVerdict, number>> = {
  strong: 0,
  maybe: 1,
  secondLook: 2,
};

/** Strong, then maybe, then second look; sample order within each group. */
export function orderQueue(
  results: readonly SampleSourcingResult[],
): readonly SampleSourcingResult[] {
  return results
    .map((result, index) => ({ result, index }))
    .sort(
      (a, b) =>
        verdictOrder[a.result.verdict] - verdictOrder[b.result.verdict] ||
        a.index - b.index,
    )
    .map(({ result }) => result);
}

export function awaitingReview(
  role: RoleSourcingState,
): readonly SampleSourcingResult[] {
  const decided = new Set(role.decisions.map((entry) => entry.resultId));

  return orderQueue(role.queue.filter((result) => !decided.has(result.id)));
}

export function canResume(pause: SamplePause | null): boolean {
  return pause !== null && resumablePauses.includes(pause.reason);
}

export function clampDwellMs(shownAtMs: number, nowMs: number): number {
  return Math.min(maxDwellMs, Math.max(0, Math.round(nowMs - shownAtMs)));
}

export function clampWeeklyApprovalTarget(value: number): number {
  return Math.min(
    maxWeeklyApprovalTarget,
    Math.max(minWeeklyApprovalTarget, Math.round(value)),
  );
}

/** Splits "A, B" into trimmed, non-empty values for a list field. */
export function parseList(text: string): readonly string[] {
  return text
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Whether a rejection carries a reason the repository accepts: at least one
 * quick pick, and a note when Other is among them.
 */
export function isValidDecision(
  outcome: DecideInput["outcome"],
  quickPicks: readonly SourcingRejectReason[],
  note: string,
): boolean {
  if (outcome === "approved") return true;
  if (quickPicks.length === 0) return false;
  return !quickPicks.includes("other") || note.trim() !== "";
}

export function decide(
  role: RoleSourcingState,
  input: DecideInput,
): RoleSourcingState {
  const result = role.queue.find((entry) => entry.id === input.resultId);
  const alreadyDecided = role.decisions.some(
    (entry) => entry.resultId === input.resultId,
  );

  if (
    result === undefined ||
    alreadyDecided ||
    !isValidDecision(input.outcome, input.quickPicks, input.note)
  ) {
    return role;
  }

  const decision: SourcingDecision = {
    resultId: result.id,
    outcome: input.outcome,
    quickPicks: input.outcome === "rejected" ? input.quickPicks : [],
    note: input.note.trim(),
    dwellMs: clampDwellMs(input.shownAtMs, input.nowMs),
    judgementShown: {
      verdict: result.verdict,
      checks: result.checks.map(({ mustHave, reading }) => ({
        mustHave,
        reading,
      })),
    },
    decidedAt: input.nowMs,
  };

  return { ...role, decisions: [decision, ...role.decisions] };
}

export function undo(
  role: RoleSourcingState,
  resultId: string,
): RoleSourcingState {
  if (!role.decisions.some((entry) => entry.resultId === resultId)) return role;

  return {
    ...role,
    decisions: role.decisions.filter((entry) => entry.resultId !== resultId),
  };
}

export function resume(role: RoleSourcingState): RoleSourcingState {
  return canResume(role.pause) ? { ...role, pause: null } : role;
}

export function setTarget(
  role: RoleSourcingState,
  value: number,
): RoleSourcingState {
  const weeklyApprovalTarget = clampWeeklyApprovalTarget(value);

  return weeklyApprovalTarget === role.weeklyApprovalTarget
    ? role
    : { ...role, weeklyApprovalTarget };
}

export function pinTarget(
  role: RoleSourcingState,
  targetId: string,
): RoleSourcingState {
  return {
    ...role,
    targets: role.targets.map((target) =>
      target.id === targetId ? { ...target, pinned: !target.pinned } : target,
    ),
  };
}

export function removeTarget(
  role: RoleSourcingState,
  targetId: string,
): RoleSourcingState {
  return {
    ...role,
    targets: role.targets.filter((target) => target.id !== targetId),
  };
}

export function hasTarget(role: RoleSourcingState, company: string): boolean {
  return role.targets.some((target) => sameName(target.company, company));
}

export function addTarget(
  role: RoleSourcingState,
  company: string,
  reason: string,
): RoleSourcingState {
  if (company.trim() === "" || hasTarget(role, company)) return role;

  const highestRank = Math.max(
    0,
    ...role.targets.map((target) => target.rank ?? 0),
  );
  const target: SampleTarget = {
    id: `added-${role.nextId}`,
    rank: highestRank + 1,
    company: company.trim(),
    source: "member",
    reason: reason.trim(),
    status: "queued",
    approved: null,
    rejected: null,
    pinned: false,
  };

  return {
    ...role,
    targets: [...role.targets, target],
    nextId: role.nextId + 1,
  };
}

export function hasExclusion(
  role: RoleSourcingState,
  company: string,
): boolean {
  return role.exclusions.some((entry) => sameName(entry.company, company));
}

export function addExclusion(
  role: RoleSourcingState,
  company: string,
  note: string,
): RoleSourcingState {
  if (company.trim() === "" || hasExclusion(role, company)) return role;

  return {
    ...role,
    exclusions: [
      ...role.exclusions,
      {
        id: `added-${role.nextId}`,
        company: company.trim(),
        kind: "member",
        note: note.trim(),
      },
    ],
    nextId: role.nextId + 1,
  };
}

/** A saved edit is a new version, written by the Member who made it. */
export function savePersona(
  role: RoleSourcingState,
  personaId: string,
  fields: PersonaFields,
  editor: string,
): RoleSourcingState {
  return {
    ...role,
    personas: role.personas.map((persona) =>
      persona.id === personaId
        ? {
            ...persona,
            ...fields,
            version: persona.version + 1,
            origin: { kind: "member", name: editor },
          }
        : persona,
    ),
  };
}

export function resolveSuggestion(
  role: RoleSourcingState,
  outcome: "accepted" | "dismissed",
): RoleSourcingState {
  return role.suggestionOutcome === null
    ? { ...role, suggestionOutcome: outcome }
    : role;
}

export function retryView(
  role: RoleSourcingState,
  view: SourcingView,
): RoleSourcingState {
  return role.retriedViews.includes(view)
    ? role
    : { ...role, retriedViews: [...role.retriedViews, view] };
}

function reduceRole(
  role: RoleSourcingState,
  action: SourcingAction,
): RoleSourcingState {
  switch (action.type) {
    case "decide":
      return decide(role, action.input);
    case "undo":
      return undo(role, action.resultId);
    case "resume":
      return resume(role);
    case "setEnabled":
      return role.enabled === action.enabled
        ? role
        : { ...role, enabled: action.enabled };
    case "setCap":
      return role.monthlyCapUsd === action.monthlyCapUsd
        ? role
        : { ...role, monthlyCapUsd: action.monthlyCapUsd };
    case "setTarget":
      return setTarget(role, action.value);
    case "pinTarget":
      return pinTarget(role, action.targetId);
    case "removeTarget":
      return removeTarget(role, action.targetId);
    case "addTarget":
      return addTarget(role, action.company, action.reason);
    case "addExclusion":
      return addExclusion(role, action.company, action.note);
    case "savePersona":
      return savePersona(role, action.personaId, action.fields, action.editor);
    case "resolveSuggestion":
      return resolveSuggestion(role, action.outcome);
    case "retryView":
      return retryView(role, action.view);
  }
}

export function sourcingReducer(
  state: SourcingState,
  action: SourcingAction,
): SourcingState {
  const current = state[action.roleId];
  const next = reduceRole(current, action);

  return next === current ? state : { ...state, [action.roleId]: next };
}
