import { filterByFocus, type V2Focus } from "../kit/v2-focus-chips";
import {
  sampleCompanies,
  sampleRoles,
  type SampleCompany,
  type SampleCompanyId,
  type SampleRole,
  type SampleRoleId,
} from "../sample-data/shared";
import {
  sampleAnsweredReplies,
  sampleHeldReplies,
  type SampleAnsweredOutcome,
  type SampleReplyCandidate,
  type SampleReplyLabel,
  type SampleReplyOutbound,
  type SampleReplyTime,
} from "../sample-data/triage";

export type SentReply = { kind: "draft" | "own"; text: string };

export type TriageAnswer =
  | {
      by: "ai";
      answeredAt: SampleReplyTime;
      outcome: SampleAnsweredOutcome;
      text: string;
      usedFacts: readonly { brain: "role" | "company"; fact: string }[];
    }
  | { by: "you"; kind: "draft" | "own"; text: string };

export type TriageItem = {
  answer: TriageAnswer | null;
  baseLabel: SampleReplyLabel;
  candidate: SampleReplyCandidate;
  companyId: SampleCompanyId;
  held: {
    draft: string;
    holdReason: string;
    missingFacts: readonly string[];
  } | null;
  id: string;
  /** `justNow` marks a reply the Member sent in this session. */
  listTime: SampleReplyTime | "justNow";
  outbound: SampleReplyOutbound;
  reply: string;
  replyTime: SampleReplyTime;
  roleId: SampleRoleId;
};

type Sent = Readonly<Record<string, SentReply>>;

const roleById = new Map<SampleRoleId, SampleRole>(
  sampleRoles.map((role) => [role.id, role]),
);
const companyById = new Map<SampleCompanyId, SampleCompany>(
  sampleCompanies.map((company) => [company.id, company]),
);

function companyOfRole(roleId: SampleRoleId): SampleCompanyId {
  const role = roleById.get(roleId);
  if (role === undefined) throw new Error(`Unknown sample role ${roleId}`);
  return role.companyId;
}

export function roleTitle(roleId: SampleRoleId): string {
  return roleById.get(roleId)?.title ?? roleId;
}

export function companyName(roleId: SampleRoleId): string {
  return companyById.get(companyOfRole(roleId))?.name ?? "";
}

const heldItems: readonly TriageItem[] = sampleHeldReplies.map((reply) => ({
  id: reply.id,
  roleId: reply.roleId,
  companyId: companyOfRole(reply.roleId),
  candidate: reply.candidate,
  baseLabel: reply.label,
  listTime: reply.receivedAt,
  replyTime: reply.receivedAt,
  outbound: reply.outbound,
  reply: reply.reply,
  held: {
    draft: reply.draft,
    holdReason: reply.holdReason,
    missingFacts: reply.missingFacts,
  },
  answer: null,
}));

const aiItems: readonly TriageItem[] = sampleAnsweredReplies.map((reply) => ({
  id: reply.id,
  roleId: reply.roleId,
  companyId: companyOfRole(reply.roleId),
  candidate: reply.candidate,
  baseLabel: reply.label,
  listTime: reply.answeredAt,
  replyTime: reply.repliedAt,
  outbound: reply.outbound,
  reply: reply.reply,
  held: null,
  answer: {
    by: "ai",
    answeredAt: reply.answeredAt,
    outcome: reply.outcome,
    text: reply.answer,
    usedFacts: reply.usedFacts,
  },
}));

/** The replies still waiting for the Member, whatever the focus. */
export function heldOpen(sent: Sent): readonly TriageItem[] {
  return heldItems.filter((item) => sent[item.id] === undefined);
}

/** The Member's own sends first, then what the AI answered. */
export function answeredItems(sent: Sent): readonly TriageItem[] {
  const byYou = heldItems.flatMap((item): TriageItem[] => {
    const reply = sent[item.id];
    if (reply === undefined) return [];
    return [
      {
        ...item,
        listTime: "justNow",
        held: null,
        answer: { by: "you", kind: reply.kind, text: reply.text },
      },
    ];
  });

  return [...byYou, ...aiItems];
}

export function inFocus(
  items: readonly TriageItem[],
  focus: V2Focus,
): readonly TriageItem[] {
  return filterByFocus(items, focus);
}

/** The preferred reply when it is listed, else the first one. */
export function selectedId(
  items: readonly TriageItem[],
  preferred: string | null,
): string | null {
  if (items.some((item) => item.id === preferred)) return preferred;
  return items[0]?.id ?? null;
}

export function effectiveLabel(
  item: TriageItem,
  labels: Readonly<Record<string, SampleReplyLabel>>,
): SampleReplyLabel {
  return labels[item.id] ?? item.baseLabel;
}
