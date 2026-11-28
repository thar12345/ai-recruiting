import type { V2ChatAssistantMessage } from "@/features/v2/chat/parts/message";
import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import {
  sampleDatabase,
  type MarketCompanyKey,
  type SampleMarketSignal,
  type SignalSource,
} from "@/features/v2/sample-data/database";

import { v2ChatReply } from "./helpers";

type TalentCompany = V2ChatPartData<"talent-company">;
type TalentSignal = Extract<
  TalentCompany,
  { status: "tracked" }
>["signals"][number];

const talentSources: Partial<Record<SignalSource, TalentSignal["source"]>> = {
  newsResearch: "newsResearch",
  ruleOverHeadcount: "ruleOverHeadcount",
  ruleOverFunding: "ruleOverFunding",
  exa: "exa",
};

function talentSource(source: SignalSource): TalentSignal["source"] {
  const mapped = talentSources[source];

  if (mapped === undefined) {
    throw new Error(`The talent card has no source for ${source}`);
  }

  return mapped;
}

function signalOf(signal: SampleMarketSignal): TalentSignal {
  return {
    id: `${signal.companyKey}-${signal.kind}`,
    kind: signal.kind,
    strength: signal.strength,
    detail: signal.detail,
    source: talentSource(signal.source),
    recordedAt: Date.parse(signal.occurredOn),
    fadesAt: signal.fadesOn === null ? null : Date.parse(signal.fadesOn),
  };
}

function fromMarketCompany(key: MarketCompanyKey) {
  const company = sampleDatabase.companies.find((item) => item.key === key);

  if (company === undefined) {
    throw new Error(`No sample company ${key}`);
  }

  return {
    company,
    base: {
      name: company.name,
      industry: company.industry,
      domain: company.domain,
      asOf: Date.parse(sampleDatabase.today),
      checkedAt: Date.parse(company.checkedOn),
      headcountSeries: sampleDatabase.headcountMonths.map((month, index) => ({
        month: Date.parse(month),
        headcount: company.headcountSeries[index] ?? 0,
      })),
      lastRound: company.lastRound,
      raisedUsd: company.totalRaisedUsd,
    },
    signals: sampleDatabase.signals
      .filter((signal) => signal.companyKey === key)
      .map(signalOf),
  };
}

function tracked(key: MarketCompanyKey, openness: number): TalentCompany {
  const { base, signals } = fromMarketCompany(key);

  return { ...base, status: "tracked", openness, signals };
}

const quillpay = tracked("quillpay", 60);
const ledgerline = tracked("ledgerline", 20);
const brightforge = tracked("brightforge", 0);

const tessellateBase = tracked("tessellate", 20);

/** Tessellate's hiring freeze reached its fade time on the day of the answer. */
const tessellate: TalentCompany =
  tessellateBase.status === "tracked"
    ? {
        ...tessellateBase,
        signals: [
          ...tessellateBase.signals,
          {
            id: "tessellate-hiringFreeze",
            kind: "hiringFreeze",
            strength: "low",
            detail: "Hiring paused across product",
            source: "newsResearch",
            recordedAt: Date.UTC(2026, 7, 29),
            fadesAt: Date.UTC(2026, 10, 27),
          },
        ],
      }
    : tessellateBase;

const otterly: TalentCompany = {
  ...fromMarketCompany("otterly").base,
  status: "dormant",
  dormantSince: Date.UTC(2026, 10, 27),
};

export const talentCompanySample: V2ChatPartData<"talent-company"> = quillpay;

export const talentCompanySamples = {
  quillpay,
  ledgerline,
  tessellate,
  brightforge,
  otterly,
} as const;

function talentTurn(
  name: keyof typeof talentCompanySamples,
  company: string,
  checked: readonly string[],
): V2ScriptedTurn {
  const reply: V2ChatAssistantMessage = v2ChatReply({
    checked,
    parts: [chatPart("talent-company", talentCompanySamples[name])],
    openIn: [{ screen: "database" }],
  });

  return {
    id: `talent-company.${name}`,
    examples: [
      name === "ledgerline"
        ? "What are the signals at Ledgerline?"
        : `What do we know about ${company}?`,
    ],
    patterns: [
      new RegExp(String.raw`\babout ${company}\b`, "iu"),
      new RegExp(
        String.raw`\b${company}\b.*\b(?:signals?|openness|headcount)\b`,
        "iu",
      ),
      new RegExp(
        String.raw`\b(?:signals?|openness|headcount)\b.*\b(?:at|for|of) ${company}\b`,
        "iu",
      ),
    ],
    reply,
  };
}

const companyChecked = ["Database › Companies", "Database › Signals"] as const;

export const talentCompanyTurns: readonly V2ScriptedTurn[] = [
  talentTurn("ledgerline", "Ledgerline", companyChecked),
  talentTurn("quillpay", "Quillpay", companyChecked),
  talentTurn("tessellate", "Tessellate", companyChecked),
  talentTurn("brightforge", "Brightforge", companyChecked),
  talentTurn("otterly", "Otterly", ["Database › Companies"]),
];

export const talentCompanyProposals: readonly V2ScriptedProposal[] = [];
