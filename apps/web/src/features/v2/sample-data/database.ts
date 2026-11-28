/**
 * Synthetic talent intelligence records for the /v2 Database screen. Nothing
 * here is read from, or written to, the database: the UI refresh is a
 * sample-data preview. Dates are built from numbers so they stay out of the
 * sample-data phone scan and are formatted by the screen.
 */

function at(
  year: number,
  month: number,
  dayOfMonth: number,
  hour = 0,
  minute = 0,
): string {
  return new Date(
    Date.UTC(year, month - 1, dayOfMonth, hour, minute),
  ).toISOString();
}

export type MarketCompanyKey =
  | "quillpay"
  | "corvid"
  | "halcyon"
  | "ledgerline"
  | "tessellate"
  | "juniper"
  | "mosaic"
  | "brightforge"
  | "otterly";

export type SignalKind =
  | "layoffs"
  | "headcountShrinking"
  | "downRound"
  | "leadershipExits"
  | "vestingCohort"
  | "hiringFreeze";

export type SignalStrength = "low" | "medium" | "high";

export type SignalSource =
  | "newsResearch"
  | "ruleOverHeadcount"
  | "ruleOverFunding"
  | "exa"
  | "calculated"
  | "faded"
  | "roleTargetList"
  | "trackingRule";

export type ChangeType =
  | "companyAdded"
  | "signalGained"
  | "signalLost"
  | "wentDormant"
  | "funding"
  | "headcount"
  | "openness";

export type PersonStage =
  | "inReview"
  | "replied"
  | "withClient"
  | "approved"
  | "rejected"
  | "contacted"
  | "interviewing";

export type SampleCompanyHistoryEntry = {
  /** ISO date, or `null` for a change made by the refresh the Member just ran. */
  readonly date: string | null;
  readonly type: ChangeType;
  readonly detail: string;
};

export type SampleMarketCompany = {
  readonly key: MarketCompanyKey;
  readonly name: string;
  readonly domain: string;
  readonly industry: string;
  readonly trackingStatus: "tracked" | "dormant";
  readonly isNew: boolean;
  /** ISO date of the last check. */
  readonly checkedOn: string;
  readonly lastRound: string;
  readonly totalRaisedUsd: number;
  /** Headcount for the last 12 months, oldest first, as `headcountMonths`. */
  readonly headcountSeries: readonly number[];
  readonly history: readonly SampleCompanyHistoryEntry[];
  readonly entry: string;
};

export type SampleMarketSignal = {
  readonly companyKey: MarketCompanyKey;
  readonly kind: SignalKind;
  readonly strength: SignalStrength;
  readonly detail: string;
  readonly source: SignalSource;
  readonly occurredOn: string;
  /** ISO date the signal fades, or `null` while the numbers still show it. */
  readonly fadesOn: string | null;
};

export type SamplePerson = {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly companyKey: MarketCompanyKey;
  readonly location: string;
  readonly profileSource: "exa" | "crustdata";
  readonly firstFoundOn: string;
  readonly foundFor: string;
  readonly furthestStage: PersonStage;
};

export type SampleRefreshRun = {
  readonly id: string;
  /** ISO time, or `null` for a refresh the Member just ran in this session. */
  readonly startedAt: string | null;
  readonly trigger: "scheduled" | "manual";
  readonly companies: number;
  readonly newsTasks: number;
  readonly signalsGained: number;
  readonly signalsLost: number;
  readonly added: number;
  readonly spendCents: number;
  readonly result:
    | { readonly kind: "completed"; readonly minutes: number }
    | { readonly kind: "stoppedAtCap" };
};

export type SampleChange = {
  readonly type: ChangeType;
  readonly companyKey: MarketCompanyKey;
  readonly detail: string;
  readonly source: SignalSource;
};

export type SampleDatabase = {
  readonly today: string;
  readonly dailyCapCents: number;
  readonly manualRunEstimateCents: number;
  /** The first day of each month the headcount series covers. */
  readonly headcountMonths: readonly string[];
  readonly companies: readonly SampleMarketCompany[];
  readonly signals: readonly SampleMarketSignal[];
  readonly people: readonly SamplePerson[];
  readonly runs: readonly SampleRefreshRun[];
  /** The changes the Updates section lists, and the run that made them. */
  readonly changes: readonly SampleChange[];
  readonly changesRunId: string;
};

/** What one simulated manual refresh adds to the dataset. */
export type SampleRefreshDelta = {
  readonly run: Omit<SampleRefreshRun, "id" | "startedAt" | "trigger">;
  readonly signals: readonly SampleMarketSignal[];
  readonly headcounts: readonly {
    readonly companyKey: MarketCompanyKey;
    readonly headcount: number;
  }[];
  readonly history: readonly {
    readonly companyKey: MarketCompanyKey;
    readonly type: ChangeType;
    readonly detail: string;
  }[];
  readonly changes: readonly SampleChange[];
};

export type SampleRefreshScenario = "completes" | "fails" | "scheduledRunning";

export const sampleRefreshScenario =
  "completes" satisfies SampleRefreshScenario;

const scheduledRunId = "run-scheduled-today";

export const sampleDatabase = {
  today: at(2026, 11, 27),
  dailyCapCents: 5000,
  manualRunEstimateCents: 420,
  headcountMonths: [
    at(2025, 12, 1),
    at(2026, 1, 1),
    at(2026, 2, 1),
    at(2026, 3, 1),
    at(2026, 4, 1),
    at(2026, 5, 1),
    at(2026, 6, 1),
    at(2026, 7, 1),
    at(2026, 8, 1),
    at(2026, 9, 1),
    at(2026, 10, 1),
    at(2026, 11, 1),
  ],
  companies: [
    {
      key: "quillpay",
      name: "Quillpay",
      domain: "quillpay.example",
      industry: "Fintech",
      trackingStatus: "tracked",
      isNew: false,
      checkedOn: at(2026, 11, 27),
      lastRound: "Series C · Feb 2024",
      totalRaisedUsd: 140_000_000,
      headcountSeries: [
        489, 492, 495, 494, 490, 486, 481, 470, 462, 455, 452, 420,
      ],
      history: [
        {
          date: at(2026, 11, 27),
          type: "signalGained",
          detail: "Layoffs (high)",
        },
        { date: at(2026, 11, 27), type: "openness", detail: "30 → 60" },
        { date: at(2026, 11, 27), type: "headcount", detail: "452 → 420" },
        {
          date: at(2026, 10, 12),
          type: "signalGained",
          detail: "Headcount shrinking (high)",
        },
      ],
      entry:
        "Tracked since 2 Sep 2026 · added from the target list for Founding Engineer at String.",
    },
    {
      key: "corvid",
      name: "Corvid Labs",
      domain: "corvid.example",
      industry: "Developer tools",
      trackingStatus: "tracked",
      isNew: false,
      checkedOn: at(2026, 11, 27),
      lastRound: "Series B extension · Oct 2026",
      totalRaisedUsd: 61_000_000,
      headcountSeries: [
        170, 171, 172, 174, 175, 176, 176, 177, 176, 176, 176, 180,
      ],
      history: [
        {
          date: at(2026, 11, 27),
          type: "signalGained",
          detail: "Leadership exits (medium)",
        },
        { date: at(2026, 11, 27), type: "headcount", detail: "176 → 180" },
        {
          date: at(2026, 11, 3),
          type: "signalGained",
          detail: "Down round (high)",
        },
      ],
      entry:
        "Tracked since 2 Sep 2026 · named in the Role Brain for Founding Engineer at String.",
    },
    {
      key: "halcyon",
      name: "Halcyon Pay",
      domain: "halcyon.example",
      industry: "Fintech",
      trackingStatus: "tracked",
      isNew: true,
      checkedOn: at(2026, 11, 27),
      lastRound: "Series B · Jan 2025",
      totalRaisedUsd: 75_000_000,
      headcountSeries: [
        225, 226, 224, 224, 223, 222, 221, 220, 219, 218, 221, 210,
      ],
      history: [
        { date: at(2026, 11, 27), type: "companyAdded", detail: "" },
        {
          date: at(2026, 11, 27),
          type: "signalGained",
          detail: "Layoffs (medium)",
        },
      ],
      entry:
        "Tracked since 27 Nov 2026 · found by news research (layoffs at a company we did not track) and confirmed through Exa.",
    },
    {
      key: "ledgerline",
      name: "Ledgerline",
      domain: "ledgerline.example",
      industry: "Fintech",
      trackingStatus: "tracked",
      isNew: false,
      checkedOn: at(2026, 11, 27),
      lastRound: "Series A · Mar 2024",
      totalRaisedUsd: 18_000_000,
      headcountSeries: [104, 103, 102, 102, 101, 101, 100, 99, 98, 97, 96, 95],
      history: [
        {
          date: at(2026, 11, 27),
          type: "signalGained",
          detail: "Headcount shrinking (medium)",
        },
      ],
      entry:
        "Tracked since 9 Oct 2026 · added from the target list for Senior Account Executive at Northwind.",
    },
    {
      key: "tessellate",
      name: "Tessellate",
      domain: "tessellate.example",
      industry: "Developer tools",
      trackingStatus: "tracked",
      isNew: false,
      checkedOn: at(2026, 11, 27),
      lastRound: "Series B · May 2025",
      totalRaisedUsd: 55_000_000,
      headcountSeries: [
        255, 256, 256, 257, 258, 258, 259, 259, 260, 260, 260, 260,
      ],
      history: [
        {
          date: at(2026, 11, 27),
          type: "signalLost",
          detail: "Hiring freeze (faded after 90 days)",
        },
        {
          date: at(2026, 11, 1),
          type: "signalGained",
          detail: "Leadership exits (medium)",
        },
      ],
      entry:
        "Tracked since 2 Sep 2026 · added from the target list for Founding Engineer at String.",
    },
    {
      key: "juniper",
      name: "Juniper Health",
      domain: "juniper.example",
      industry: "Health tech",
      trackingStatus: "tracked",
      isNew: false,
      checkedOn: at(2026, 11, 27),
      lastRound: "Series C · Aug 2023",
      totalRaisedUsd: 120_000_000,
      headcountSeries: [
        310, 310, 311, 311, 310, 310, 310, 310, 310, 310, 310, 310,
      ],
      history: [
        {
          date: at(2026, 11, 26),
          type: "signalGained",
          detail: "Vesting cohort (low)",
        },
      ],
      entry:
        "Tracked since 9 Oct 2026 · added from the target list for Senior Account Executive at Northwind.",
    },
    {
      key: "mosaic",
      name: "Mosaic Data",
      domain: "mosaic.example",
      industry: "Developer tools",
      trackingStatus: "tracked",
      isNew: true,
      checkedOn: at(2026, 11, 27),
      lastRound: "Series A · Sep 2025",
      totalRaisedUsd: 24_000_000,
      headcountSeries: [80, 81, 82, 83, 84, 84, 85, 86, 86, 87, 88, 88],
      history: [{ date: at(2026, 11, 27), type: "companyAdded", detail: "" }],
      entry:
        "Tracked since 27 Nov 2026 · added from the target list for Founding Engineer at String.",
    },
    {
      key: "brightforge",
      name: "Brightforge",
      domain: "brightforge.example",
      industry: "AI infrastructure",
      trackingStatus: "tracked",
      isNew: false,
      checkedOn: at(2026, 11, 27),
      lastRound: "Seed extension · Nov 2026",
      totalRaisedUsd: 9_000_000,
      headcountSeries: [58, 58, 58, 59, 59, 59, 59, 60, 60, 60, 60, 60],
      history: [
        {
          date: at(2026, 11, 27),
          type: "funding",
          detail: "seed extension, $4M",
        },
        {
          date: at(2026, 11, 27),
          type: "signalLost",
          detail: "Stalled funding (no longer true)",
        },
      ],
      entry:
        "Tracked since 2 Sep 2026 · added from the target list for Founding Engineer at String.",
    },
    {
      key: "otterly",
      name: "Otterly",
      domain: "otterly.example",
      industry: "Developer tools",
      trackingStatus: "dormant",
      isNew: false,
      checkedOn: at(2026, 11, 26),
      lastRound: "Series A · Feb 2025",
      totalRaisedUsd: 30_000_000,
      headcountSeries: [
        140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140,
      ],
      history: [
        {
          date: at(2026, 11, 27),
          type: "wentDormant",
          detail: "no new data for 90 days",
        },
      ],
      entry:
        "Tracked since 14 Jul 2026 · added from the target list for Head of Design at Lumen. Dormant companies are not checked daily.",
    },
  ],
  signals: [
    {
      companyKey: "quillpay",
      kind: "layoffs",
      strength: "high",
      detail: "Around 12% of staff, engineering included",
      source: "newsResearch",
      occurredOn: at(2026, 11, 27),
      fadesOn: at(2027, 2, 25),
    },
    {
      companyKey: "quillpay",
      kind: "headcountShrinking",
      strength: "high",
      detail: "Down 14% over 6 months",
      source: "ruleOverHeadcount",
      occurredOn: at(2026, 10, 12),
      fadesOn: null,
    },
    {
      companyKey: "corvid",
      kind: "downRound",
      strength: "high",
      detail: "Series B extension at a lower valuation",
      source: "newsResearch",
      occurredOn: at(2026, 11, 3),
      fadesOn: at(2027, 2, 1),
    },
    {
      companyKey: "corvid",
      kind: "leadershipExits",
      strength: "medium",
      detail: "Head of engineering left",
      source: "newsResearch",
      occurredOn: at(2026, 11, 27),
      fadesOn: at(2027, 2, 25),
    },
    {
      companyKey: "halcyon",
      kind: "layoffs",
      strength: "medium",
      detail: "Sales and support teams",
      source: "newsResearch",
      occurredOn: at(2026, 11, 27),
      fadesOn: at(2027, 2, 25),
    },
    {
      companyKey: "ledgerline",
      kind: "headcountShrinking",
      strength: "medium",
      detail: "Down 6% over 6 months",
      source: "ruleOverHeadcount",
      occurredOn: at(2026, 11, 27),
      fadesOn: null,
    },
    {
      companyKey: "tessellate",
      kind: "leadershipExits",
      strength: "medium",
      detail: "A founder stepped back",
      source: "newsResearch",
      occurredOn: at(2026, 11, 1),
      fadesOn: at(2027, 1, 30),
    },
    {
      companyKey: "juniper",
      kind: "vestingCohort",
      strength: "low",
      detail: "Large 2022 hiring cohort passing 4 years",
      source: "ruleOverHeadcount",
      occurredOn: at(2026, 11, 26),
      fadesOn: null,
    },
  ],
  people: [
    {
      id: "person-okafor",
      name: "Tom Okafor",
      title: "Product Engineer",
      companyKey: "quillpay",
      location: "London, UK",
      profileSource: "exa",
      firstFoundOn: at(2026, 11, 27),
      foundFor: "Founding Engineer · String",
      furthestStage: "inReview",
    },
    {
      id: "person-raman",
      name: "Priya Raman",
      title: "Senior Software Engineer",
      companyKey: "corvid",
      location: "London, UK",
      profileSource: "exa",
      firstFoundOn: at(2026, 11, 14),
      foundFor: "Founding Engineer · String",
      furthestStage: "replied",
    },
    {
      id: "person-tanaka",
      name: "Aiko Tanaka",
      title: "Full-stack Engineer",
      companyKey: "corvid",
      location: "London, UK",
      profileSource: "exa",
      firstFoundOn: at(2026, 11, 14),
      foundFor: "Founding Engineer · String",
      furthestStage: "withClient",
    },
    {
      id: "person-reyes",
      name: "Daniel Reyes",
      title: "Senior Account Executive",
      companyKey: "quillpay",
      location: "New York, US",
      profileSource: "exa",
      firstFoundOn: at(2026, 10, 20),
      foundFor: "Senior Account Executive · Northwind",
      furthestStage: "approved",
    },
    {
      id: "person-hill",
      name: "Marcus Hill",
      title: "Account Executive",
      companyKey: "ledgerline",
      location: "New York, US",
      profileSource: "exa",
      firstFoundOn: at(2026, 10, 9),
      foundFor: "Senior Account Executive · Northwind",
      furthestStage: "rejected",
    },
    {
      id: "person-carter",
      name: "Ben Carter",
      title: "Software Engineer",
      companyKey: "brightforge",
      location: "London, UK",
      profileSource: "exa",
      firstFoundOn: at(2026, 10, 3),
      foundFor: "Founding Engineer · String",
      furthestStage: "contacted",
    },
    {
      id: "person-vogt",
      name: "Lena Vogt",
      title: "Design Lead",
      companyKey: "tessellate",
      location: "Berlin, DE",
      profileSource: "crustdata",
      firstFoundOn: at(2026, 10, 2),
      foundFor: "Head of Design · Lumen",
      furthestStage: "interviewing",
    },
    {
      id: "person-marin",
      name: "Sofia Marin",
      title: "Principal Designer",
      companyKey: "otterly",
      location: "Remote, EU",
      profileSource: "crustdata",
      firstFoundOn: at(2026, 7, 18),
      foundFor: "Head of Design · Lumen",
      furthestStage: "rejected",
    },
  ],
  runs: [
    {
      id: scheduledRunId,
      startedAt: at(2026, 11, 27, 6, 2),
      trigger: "scheduled",
      companies: 8,
      newsTasks: 12,
      signalsGained: 4,
      signalsLost: 2,
      added: 2,
      spendCents: 3140,
      result: { kind: "completed", minutes: 14 },
    },
    {
      id: "run-scheduled-26",
      startedAt: at(2026, 11, 26, 6, 1),
      trigger: "scheduled",
      companies: 7,
      newsTasks: 12,
      signalsGained: 1,
      signalsLost: 0,
      added: 0,
      spendCents: 2810,
      result: { kind: "completed", minutes: 12 },
    },
    {
      id: "run-scheduled-25",
      startedAt: at(2026, 11, 25, 6, 0),
      trigger: "scheduled",
      companies: 7,
      newsTasks: 11,
      signalsGained: 0,
      signalsLost: 1,
      added: 1,
      spendCents: 2675,
      result: { kind: "completed", minutes: 12 },
    },
    {
      id: "run-manual-24",
      startedAt: at(2026, 11, 24, 14, 20),
      trigger: "manual",
      companies: 6,
      newsTasks: 4,
      signalsGained: 2,
      signalsLost: 0,
      added: 0,
      spendCents: 980,
      result: { kind: "completed", minutes: 6 },
    },
    {
      id: "run-scheduled-24",
      startedAt: at(2026, 11, 24, 6, 3),
      trigger: "scheduled",
      companies: 6,
      newsTasks: 11,
      signalsGained: 0,
      signalsLost: 0,
      added: 0,
      spendCents: 4020,
      result: { kind: "stoppedAtCap" },
    },
  ],
  changes: [
    {
      type: "companyAdded",
      companyKey: "halcyon",
      detail:
        "Fintech, 210 people. Found by news research and confirmed through Exa.",
      source: "newsResearch",
    },
    {
      type: "companyAdded",
      companyKey: "mosaic",
      detail:
        "Developer tools, 88 people. On the target list for Founding Engineer at String.",
      source: "roleTargetList",
    },
    {
      type: "signalGained",
      companyKey: "quillpay",
      detail: "Layoffs (high): around 12% of staff, engineering included",
      source: "newsResearch",
    },
    {
      type: "signalGained",
      companyKey: "halcyon",
      detail: "Layoffs (medium): sales and support teams",
      source: "newsResearch",
    },
    {
      type: "signalGained",
      companyKey: "ledgerline",
      detail: "Headcount shrinking (medium): down 6% over 6 months",
      source: "ruleOverHeadcount",
    },
    {
      type: "signalGained",
      companyKey: "corvid",
      detail: "Leadership exits (medium): head of engineering left",
      source: "newsResearch",
    },
    {
      type: "signalLost",
      companyKey: "tessellate",
      detail: "Hiring freeze faded after 90 days",
      source: "faded",
    },
    {
      type: "signalLost",
      companyKey: "brightforge",
      detail: "Stalled funding is no longer true after a new round",
      source: "ruleOverFunding",
    },
    {
      type: "funding",
      companyKey: "brightforge",
      detail: "Seed extension of $4M",
      source: "exa",
    },
    {
      type: "headcount",
      companyKey: "quillpay",
      detail: "452 → 420",
      source: "exa",
    },
    {
      type: "headcount",
      companyKey: "corvid",
      detail: "176 → 180",
      source: "exa",
    },
    {
      type: "openness",
      companyKey: "quillpay",
      detail: "30 → 60",
      source: "calculated",
    },
    {
      type: "wentDormant",
      companyKey: "otterly",
      detail: "No new data for 90 days, so daily checks stop",
      source: "trackingRule",
    },
  ],
  changesRunId: scheduledRunId,
} as const satisfies SampleDatabase;

/** The first manual refresh: one new signal and one headcount change. */
export const sampleFirstManualDelta = {
  run: {
    companies: 8,
    newsTasks: 3,
    signalsGained: 1,
    signalsLost: 0,
    added: 0,
    spendCents: 420,
    result: { kind: "completed", minutes: 1 },
  },
  signals: [
    {
      companyKey: "juniper",
      kind: "hiringFreeze",
      strength: "low",
      detail: "Hiring paused outside engineering",
      source: "newsResearch",
      occurredOn: sampleDatabase.today,
      fadesOn: at(2027, 2, 25),
    },
  ],
  headcounts: [{ companyKey: "ledgerline", headcount: 94 }],
  history: [
    { companyKey: "ledgerline", type: "headcount", detail: "95 → 94" },
    {
      companyKey: "juniper",
      type: "signalGained",
      detail: "Hiring freeze (low)",
    },
  ],
  changes: [
    {
      type: "signalGained",
      companyKey: "juniper",
      detail: "Hiring freeze (low): hiring paused outside engineering",
      source: "newsResearch",
    },
    {
      type: "headcount",
      companyKey: "ledgerline",
      detail: "95 → 94",
      source: "exa",
    },
    {
      type: "openness",
      companyKey: "juniper",
      detail: "10 → 20",
      source: "calculated",
    },
  ],
} as const satisfies SampleRefreshDelta;

/** Every later manual refresh, until the daily cap is used: nothing changed. */
export const sampleEmptyDelta = {
  run: {
    companies: 8,
    newsTasks: 3,
    signalsGained: 0,
    signalsLost: 0,
    added: 0,
    spendCents: 420,
    result: { kind: "completed", minutes: 1 },
  },
  signals: [],
  headcounts: [],
  history: [],
  changes: [],
} as const satisfies SampleRefreshDelta;
