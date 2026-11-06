import { screen, within } from "@testing-library/react";
import { useTranslations } from "next-intl";
import { describe, expect, it } from "vitest";

import type {
  SourcingCandidateStatusView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { row, roleId, threadId } from "./results-test-fixtures";
import {
  AlsoInStatus,
  CandidateStatus,
  CandidateStatusIcon,
  ChecklistEvidenceList,
  eligibilityText,
  reasonText,
  statusIsScoring,
  tenureText,
  tierText,
  trajectoryText,
  WhyChips,
  type Translate,
} from "./results-evidence";

const alsoIn = (
  decision: NonNullable<SourcingResultsRowView["alsoIn"]>["decision"],
) => ({
  decision,
  runId: "44444444-4444-4444-8444-444444444444",
  runNumber: 3,
  strategyId: threadId,
  threadNumber: 1,
  threadTitle: null,
});

function Probe({ render }: Readonly<{ render: (t: Translate) => string }>) {
  const t = useTranslations("Product.Role.sourcing");
  return <p>{render(t)}</p>;
}

function text(render: (t: Translate) => string) {
  const { container } = renderWithIntl(<Probe render={render} />);
  return container.textContent;
}

function AlsoIn({
  decision,
  inThreadId = threadId,
  strategyId = threadId,
}: Readonly<{
  decision: ReturnType<typeof alsoIn>["decision"];
  inThreadId?: string | null;
  strategyId?: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <p data-testid="also-in">
      <AlsoInStatus
        alsoIn={{ ...alsoIn(decision), strategyId }}
        roleId={roleId}
        t={t}
        threadId={inThreadId}
      />
    </p>
  );
}

describe("AlsoInStatus", () => {
  it.each([
    ["pending", "Pending"],
    // PRO-329 (D4): Skip is gone, so a skipped Candidacy reads as undecided.
    ["skipped", "Pending"],
    ["approved", "Approved"],
    ["rejected", "Rejected"],
  ] as const)("reads a %s decision as %s", (decision, word) => {
    renderWithIntl(<AlsoIn decision={decision} />);
    expect(screen.getByTestId("also-in")).toHaveTextContent(
      `Also in Run 3 · ${word}`,
    );
  });

  it.each([
    ["an earlier run of the same chat", threadId, threadId],
    ["another chat", "33333333-3333-4333-8333-333333333333", threadId],
  ])(
    "links %s to the chat only, with no run or step",
    (_name, strategyId, inThreadId) => {
      renderWithIntl(
        <AlsoIn
          decision="approved"
          inThreadId={inThreadId}
          strategyId={strategyId}
        />,
      );
      expect(screen.getByRole("link")).toHaveAttribute(
        "href",
        `/roles/${roleId}/sourcing?thread=${strategyId}`,
      );
    },
  );
});

function Status({
  fullyScored = true,
  runStatus = "completed",
  status,
}: Readonly<{
  fullyScored?: boolean;
  runStatus?: string;
  status: SourcingCandidateStatusView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <p data-testid="status">
      <CandidateStatus
        fullyScored={fullyScored}
        roleId={roleId}
        runStatus={runStatus}
        status={status}
        t={t}
        threadId={threadId}
      />
    </p>
  );
}

describe("CandidateStatus (PRO-357)", () => {
  it.each([
    [{ kind: "approved", reasonText: null }, "Approved · in the Ready pool"],
    [
      { kind: "approved", reasonText: "Strong fit" },
      "Approved · Strong fit · in the Ready pool",
    ],
    [{ kind: "rejected", reasonText: "Too senior" }, "Rejected · Too senior"],
    [{ kind: "rejected", reasonText: null }, "Rejected"],
    [{ kind: "undecided_eligible" }, "Undecided · eligible"],
    [{ kind: "eligibility", eligibility: "suppressed" }, "Suppressed"],
    [{ kind: "eligibility", eligibility: "duplicate" }, "Already a candidacy"],
  ] as const)("reads %j as %s", (status, words) => {
    renderWithIntl(<Status status={status} />);
    expect(screen.getByTestId("status")).toHaveTextContent(words);
  });

  it("hands an Also-in row to the Also-in reading", () => {
    renderWithIntl(
      <Status status={{ kind: "also_in", alsoIn: alsoIn("approved") }} />,
    );
    expect(screen.getByTestId("status")).toHaveTextContent(
      "Also in Run 3 · Approved",
    );
  });

  it("reads an eligible row in a run still scoring as scoring", () => {
    renderWithIntl(
      <Status
        runStatus="evaluating"
        status={{ kind: "eligibility", eligibility: "eligible" }}
      />,
    );
    expect(screen.getByTestId("status")).toHaveTextContent(
      "Scored — run incomplete",
    );
  });
});

describe("a candidate still awaiting the judge", () => {
  const awaiting = {
    ...row,
    checklistEvidence: null,
    eligibility: "awaiting_judgement" as const,
    scoringState: "pending" as const,
  };

  it.each(["queued", "running", "evaluating"])(
    "still reads Scoring… with its loader icon in a run that is %s",
    (runStatus) => {
      const { container } = renderWithIntl(
        <>
          <Evidence form="list" row={awaiting} runStatus={runStatus} />
          <Status
            runStatus={runStatus}
            status={{ kind: "eligibility", eligibility: "awaiting_judgement" }}
          />
        </>,
      );
      expect(screen.getByRole("listitem")).toHaveTextContent("Scoring…");
      expect(screen.getByTestId("status")).toHaveTextContent("Scoring…");
      const loaders = container.querySelectorAll("svg.lucide-loader-circle");
      expect(loaders).toHaveLength(1);
      for (const loader of loaders) {
        expect(loader).toHaveClass(
          "animate-spin",
          "motion-reduce:animate-none",
        );
      }
    },
  );

  it.each(["failed", "cancelled", "completed"])(
    "reads a static Scoring incomplete, with no loader icon and no second line, once the run is %s",
    (runStatus) => {
      const { container } = renderWithIntl(
        <>
          <Evidence form="list" row={awaiting} runStatus={runStatus} />
          <Evidence form="chips" row={awaiting} runStatus={runStatus} />
          <Status
            runStatus={runStatus}
            status={{ kind: "eligibility", eligibility: "awaiting_judgement" }}
          />
        </>,
      );
      expect(screen.queryByRole("listitem")).toBeNull();
      expect(screen.queryByText("Scoring…")).toBeNull();
      expect(screen.getByTestId("status")).toHaveTextContent(
        "Scoring incomplete",
      );
      expect(container.querySelector("svg.lucide-loader-circle")).toBeNull();
      expect(container.querySelector(".animate-spin")).toBeNull();
    },
  );

  it("spins the loader of a requirement awaiting its verdict while the run is evaluating", () => {
    const pending = {
      closeness: null,
      evidence: emptyDetail,
      id: "attribute",
      judgement: null,
      status: "pending_judgement" as const,
    };
    const { container } = renderWithIntl(
      <Evidence
        form="list"
        row={checklistRow([pending])}
        runStatus="evaluating"
      />,
    );
    expect(container.querySelector("svg.lucide-loader-circle")).toHaveClass(
      "animate-spin",
      "motion-reduce:animate-none",
    );
  });

  it("reads a requirement awaiting its verdict as Not judged, with the static icon, once the run ended", () => {
    const pending = {
      closeness: null,
      evidence: emptyDetail,
      id: "attribute",
      judgement: null,
      status: "pending_judgement" as const,
    };
    const { container } = renderWithIntl(
      <Evidence form="list" row={checklistRow([pending])} runStatus="failed" />,
    );
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Attribute · Not judged",
    );
    expect(container.querySelector("svg.lucide-loader-circle")).toBeNull();
    expect(container.querySelector(".animate-spin")).toBeNull();
  });
});

describe("evidence text", () => {
  it("names each eligibility in words", () => {
    expect(
      text((t) => eligibilityText(t, "suppressed", "completed", false)),
    ).toBe("Suppressed");
  });

  it("reads an unscored legacy row by why it is unscored", () => {
    const unscored = { ...row, tier: null, rankingReason: null };
    expect(text((t) => tierText(t, unscored, "evaluating"))).toBe("Scoring…");
    expect(text((t) => reasonText(t, unscored, "evaluating"))).toBe(
      "Reason pending.",
    );
  });

  it("reads trajectory and tenure from the saved facts", () => {
    expect(
      text(
        (t) =>
          `${trajectoryText(t, { ...row, trajectory: { label: "steady", promotions: 1, spanMonths: 47 } })}`,
      ),
    ).toContain("Steady");
    expect(text((t) => tenureText(t, row))).toContain("2.9");
  });
});

const emptyDetail = {
  ageBasis: null,
  companyHeadcount: null,
  companyRoundOn: null,
  companyStage: null,
  definitionId: null,
  employer: null,
  estimatedAge: null,
  graduationYear: null,
  growthMeasured: null,
  growthPctPerYear: null,
  inferredGender: null,
  months: null,
  promotions: null,
  stageMeasured: null,
  truncated: null,
  years: null,
};

type Requirements = NonNullable<
  SourcingResultsRowView["checklistEvidence"]
>["requirements"];

function checklistRow(
  requirements: Requirements,
  overrides: Partial<SourcingResultsRowView> = {},
): SourcingResultsRowView {
  return {
    ...row,
    band: "match",
    checklistEvidence: {
      closeness: 1,
      judgement: { state: "none" },
      requirements,
      evaluatorVersion: 1,
      schemaVersion: 6,
    },
    displayedScore: 90,
    evaluationKind: "checklist",
    ...overrides,
  };
}

function Evidence({
  form,
  labels = { attribute: "Attribute" },
  row: evidenceRow,
  runStatus,
}: Readonly<{
  form: "chips" | "list";
  labels?: Readonly<Record<string, string>>;
  row: SourcingResultsRowView;
  runStatus?: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return form === "chips" ? (
    <WhyChips
      requirementLabels={labels}
      row={evidenceRow}
      {...(runStatus === undefined ? {} : { runStatus })}
      t={t}
    />
  ) : (
    <ChecklistEvidenceList
      requirementLabels={labels}
      row={evidenceRow}
      {...(runStatus === undefined ? {} : { runStatus })}
      t={t}
    />
  );
}

describe.each([
  ["the Why chips", "chips"],
  ["the Focus checklist list", "list"],
] as const)(
  "figures each requirement was decided on in %s (PRO-313)",
  (_label, form) => {
    const renderEvidence = (
      detail: Record<string, unknown>,
      status: "fail" | "near" | "pass" | "unverified" = "pass",
    ) =>
      renderWithIntl(
        <Evidence
          form={form}
          row={checklistRow([
            {
              closeness: status === "unverified" ? null : 1,
              evidence: { ...emptyDetail, ...detail },
              id: "attribute",
              judgement: null,
              status,
            },
          ])}
        />,
      );
    it.each([
      [
        "a lower bound from the first job",
        { ageBasis: "first_job", estimatedAge: 29, truncated: true },
        "at least 29 · from first job",
      ],
      [
        "an age from a graduation already past",
        { ageBasis: "degree_end", estimatedAge: 24, graduationYear: 2020 },
        "about 24 · graduated 2020",
      ],
      [
        "an age from a graduation still ahead",
        { ageBasis: "degree_start", estimatedAge: 20, graduationYear: 2099 },
        "about 20 · graduates 2099",
      ],
      [
        "an age from degree dates alone",
        { ageBasis: "degree_end", estimatedAge: 24 },
        "about 24 · from degree dates",
      ],
      [
        "an age from high school dates",
        { ageBasis: "high_school", estimatedAge: 24 },
        "about 24 · from high school dates",
      ],
      [
        "an age from the first job",
        { ageBasis: "first_job", estimatedAge: 29 },
        "about 29 · from first job",
      ],
      ["an age with no stated basis", { estimatedAge: 24 }, "about 24"],
      [
        "a graduation year already past",
        { graduationYear: 2020 },
        "Graduated 2020",
      ],
      [
        "a graduation year still ahead",
        { graduationYear: 2099 },
        "Graduates 2099",
      ],
      [
        "a female inference",
        { inferredGender: "female" },
        "Likely female · from first name",
      ],
      [
        "a male inference",
        { inferredGender: "male" },
        "Likely male · from first name",
      ],
      [
        "a stage and headcount read while there",
        {
          companyHeadcount: 120,
          companyStage: "series_c",
          stageMeasured: "while_there",
        },
        "Series C while there · 120 people while there",
      ],
      [
        "a stage and headcount read today",
        {
          companyHeadcount: 120,
          companyStage: "series_c",
          stageMeasured: "today",
        },
        "Series C today · 120 people today",
      ],
      [
        "a stage alone",
        { companyStage: "series_c", stageMeasured: "while_there" },
        "Series C while there",
      ],
      [
        "a headcount alone",
        { companyHeadcount: 120, stageMeasured: "today" },
        "120 people today",
      ],
      [
        "both figures with no provenance",
        { companyHeadcount: 120, companyStage: "series_c" },
        "Series C · 120 people",
      ],
      [
        "an age and a gender together",
        {
          ageBasis: "degree_end",
          estimatedAge: 24,
          inferredGender: "female",
        },
        "about 24 · from degree dates · Likely female · from first name",
      ],
    ])("shows %s", (_name, detail, caption) => {
      renderEvidence(detail);
      expect(screen.getByText("Attribute · Met")).toBeInTheDocument();
      expect(screen.getByText(caption)).toBeInTheDocument();
    });

    it("keeps the figures beside a failing gender requirement and a near age", () => {
      renderEvidence({ inferredGender: "male" }, "fail");
      expect(screen.getByText("Attribute · Not met")).toBeInTheDocument();
      expect(
        screen.getByText("Likely male · from first name"),
      ).toBeInTheDocument();
    });

    it("shows a lower bound beside an unverified requirement as Not known", () => {
      renderEvidence(
        { ageBasis: "first_job", estimatedAge: 29, truncated: true },
        "unverified",
      );
      expect(screen.getByText("Attribute · Not known")).toBeInTheDocument();
      expect(
        screen.getByText("at least 29 · from first job"),
      ).toBeInTheDocument();
    });

    it("shows no caption when every figure is null", () => {
      renderEvidence({}, "unverified");
      expect(screen.getByText("Attribute · Not known")).toBeInTheDocument();
      expect(document.querySelectorAll("p.type-caption")).toHaveLength(0);
    });

    it("keeps today's growth text and adds the stage beneath it", () => {
      renderEvidence({
        companyStage: "series_c",
        growthMeasured: "while_there",
        growthPctPerYear: 30,
        stageMeasured: "while_there",
      });
      expect(
        screen.getByText("Attribute · Met · +30%/yr while there"),
      ).toBeInTheDocument();
      expect(screen.getByText("Series C while there")).toBeInTheDocument();
    });

    it("renders a growth-only detail exactly as before", () => {
      renderEvidence({ growthMeasured: "today", growthPctPerYear: 12 });
      expect(
        screen.getByText("Attribute · Met · +12%/yr measured today"),
      ).toBeInTheDocument();
      expect(document.querySelectorAll("p.type-caption")).toHaveLength(0);
    });

    describe("funding round figures (PRO-318)", () => {
      it.each<
        [
          string,
          Record<string, unknown>,
          "fail" | "near" | "pass",
          string,
          string,
        ]
      >([
        [
          "a wanted round in the window",
          { companyRoundOn: "2026-03-15", companyStage: "series_c" },
          "pass",
          "Attribute · Met",
          "Raised Series C · Mar 2026",
        ],
        [
          "a wanted round in the grace band",
          { companyRoundOn: "2025-07-20", companyStage: "series_c" },
          "near",
          "Attribute · Near",
          "Raised Series C · Jul 2025",
        ],
        [
          "an untyped or post-IPO equity round",
          { companyRoundOn: "2026-03-15" },
          "pass",
          "Attribute · Met",
          "Raised Mar 2026",
        ],
        [
          "an IPO in the window",
          { companyRoundOn: "2026-03-15", companyStage: "ipo" },
          "pass",
          "Attribute · Met",
          "Went public · Mar 2026",
        ],
        [
          "a newest round that is too old",
          { companyRoundOn: "2023-06-30", companyStage: "series_b" },
          "fail",
          "Attribute · Not met",
          "Last raised Series B · Jun 2023",
        ],
        [
          "a newest round inside the window but below the wanted stage",
          { companyRoundOn: "2026-03-15", companyStage: "series_b" },
          "fail",
          "Attribute · Not met",
          "Last raised Series B · Mar 2026",
        ],
        [
          "a newest round with no stage",
          { companyRoundOn: "2023-06-01" },
          "fail",
          "Attribute · Not met",
          "Last raised Jun 2023",
        ],
        [
          "a newest round at the Growth stage",
          { companyRoundOn: "2025-06-15", companyStage: "growth" },
          "fail",
          "Attribute · Not met",
          "Last raised Growth · Jun 2025",
        ],
        [
          "an old IPO as the newest round",
          { companyRoundOn: "2015-05-01", companyStage: "ipo" },
          "fail",
          "Attribute · Not met",
          "Went public · May 2015",
        ],
        [
          "a round dated after today",
          { companyRoundOn: "2099-01-20", companyStage: "series_c" },
          "pass",
          "Attribute · Met",
          "Raised Series C · Jan 2099",
        ],
        [
          "the first day of a month, in UTC",
          { companyRoundOn: "2026-03-01", companyStage: "series_c" },
          "pass",
          "Attribute · Met",
          "Raised Series C · Mar 2026",
        ],
        [
          "the last day of a month, in UTC",
          { companyRoundOn: "2025-12-31", companyStage: "series_c" },
          "pass",
          "Attribute · Met",
          "Raised Series C · Dec 2025",
        ],
      ])("shows %s", (_name, detail, status, badge, caption) => {
        renderEvidence(detail, status);
        expect(screen.getByText(badge)).toBeInTheDocument();
        expect(screen.getByText(caption)).toBeInTheDocument();
      });

      it("keeps today's text when another operand failed and no round is written", () => {
        renderEvidence(
          { companyHeadcount: 120, stageMeasured: "today" },
          "fail",
        );
        expect(screen.getByText("Attribute · Not met")).toBeInTheDocument();
        expect(screen.getByText("120 people today")).toBeInTheDocument();
        expect(screen.queryByText(/raised/iu)).toBeNull();
      });

      it("shows no round for an unverified requirement with no funding record", () => {
        renderEvidence({}, "unverified");
        expect(screen.getByText("Attribute · Not known")).toBeInTheDocument();
        expect(screen.queryByText(/raised/iu)).toBeNull();
        expect(document.querySelectorAll("p.type-caption")).toHaveLength(0);
      });

      it("does not print a round's stage as a held stage", () => {
        renderEvidence({
          companyRoundOn: "2026-03-15",
          companyStage: "series_c",
        });
        expect(
          screen.getByText("Raised Series C · Mar 2026"),
        ).toBeInTheDocument();
        expect(screen.queryByText("Series C", { exact: true })).toBeNull();
        expect(screen.queryByText(/while there|today/u)).toBeNull();
      });

      it("keeps growth in the badge beside a round caption", () => {
        renderEvidence({
          companyRoundOn: "2026-03-15",
          companyStage: "series_c",
          growthMeasured: "while_there",
          growthPctPerYear: 30,
        });
        expect(
          screen.getByText("Attribute · Met · +30%/yr while there"),
        ).toBeInTheDocument();
        expect(
          screen.getByText("Raised Series C · Mar 2026"),
        ).toBeInTheDocument();
      });

      it("drops the caption and the stage for a value that is not a calendar day", () => {
        renderEvidence({
          companyRoundOn: "2026-3-5",
          companyStage: "series_c",
        });
        expect(screen.getByText("Attribute · Met")).toBeInTheDocument();
        expect(screen.queryByText(/Series C/u)).toBeNull();
        expect(screen.queryByText(/Invalid/u)).toBeNull();
        expect(document.querySelectorAll("p.type-caption")).toHaveLength(0);
      });
    });
  },
);

describe("ChecklistEvidenceList (PRO-370)", () => {
  const requirement = (
    id: string,
    status: Requirements[number]["status"],
  ): Requirements[number] => ({
    closeness: status === "unverified" ? null : 1,
    evidence: emptyDetail,
    id,
    judgement: null,
    status,
  });

  it.each([
    ["pass", "Met"],
    ["near", "Near"],
    ["fail", "Not met"],
    ["unverified", "Not known"],
    ["pending_judgement", "Scoring…"],
  ] as const)(
    "reads a %s requirement as text with an icon of its own shape",
    (status, word) => {
      renderWithIntl(
        <Evidence
          form="list"
          labels={{ attribute: "Attribute" }}
          row={checklistRow([requirement("attribute", status)])}
        />,
      );
      const item = screen.getByRole("listitem");
      expect(item).toHaveTextContent(`Attribute · ${word}`);
      const icon = item.querySelector("svg");
      expect(icon).toHaveAttribute("aria-hidden", "true");
    },
  );

  it("gives each status a different icon", () => {
    renderWithIntl(
      <Evidence
        form="list"
        labels={{ a: "A", b: "B", c: "C", d: "D", e: "E" }}
        row={checklistRow([
          requirement("a", "pass"),
          requirement("b", "near"),
          requirement("c", "fail"),
          requirement("d", "unverified"),
          requirement("e", "pending_judgement"),
        ])}
      />,
    );
    const shapes = screen
      .getAllByRole("listitem")
      .map((item) => item.querySelector("svg")?.getAttribute("class") ?? "");
    expect(new Set(shapes).size).toBe(5);
  });

  it("falls back to the raw id for a requirement the strategy no longer carries", () => {
    renderWithIntl(
      <Evidence
        form="list"
        labels={{}}
        row={checklistRow([requirement("removed-requirement", "unverified")])}
      />,
    );
    expect(
      screen.getByText("removed-requirement · Not known"),
    ).toBeInTheDocument();
  });

  it("names the judge's verdict and keeps its sentence visible", () => {
    renderWithIntl(
      <Evidence
        form="list"
        labels={{ judged: "Sells to banks" }}
        row={checklistRow([
          {
            ...requirement("judged", "near"),
            judgement: {
              explanation: "Sold to credit unions, not banks.",
              verdict: "partly",
            },
          },
        ])}
      />,
    );
    expect(screen.getByText("Sells to banks · Partly met")).toBeInTheDocument();
    expect(
      screen.getByText("Sold to credit unions, not banks."),
    ).toBeInTheDocument();
  });

  it("reads an unresolved judgement requirement on a not-fully-scored row as Not judged", () => {
    renderWithIntl(
      <Evidence
        form="list"
        row={checklistRow([requirement("attribute", "pending_judgement")], {
          notFullyScored: true,
        })}
      />,
    );
    expect(screen.getByText("Attribute · Not judged")).toBeInTheDocument();
  });

  it("stands one Scoring… line in for a row awaiting the AI judge", () => {
    renderWithIntl(
      <Evidence
        form="list"
        row={{
          ...row,
          checklistEvidence: null,
          eligibility: "awaiting_judgement",
          scoringState: "pending",
        }}
      />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent("Scoring…");
  });

  it("renders nothing for a row with no evidence and nothing pending", () => {
    const { container } = renderWithIntl(
      <Evidence form="list" row={{ ...row, checklistEvidence: null }} />,
    );
    expect(within(container).queryByRole("list")).toBeNull();
  });
});

describe("CandidateStatusIcon (PRO-370)", () => {
  it.each([
    { kind: "approved", reasonText: null },
    { kind: "approved", reasonText: "Strong trajectory" },
    { kind: "rejected", reasonText: null },
    { kind: "undecided_eligible" },
    { kind: "also_in", alsoIn: alsoIn("approved") },
    { kind: "eligibility", eligibility: "suppressed" },
  ] as const)("draws a decorative icon for %j", (status) => {
    const { container } = renderWithIntl(
      <CandidateStatusIcon status={status} />,
    );
    expect(container.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("spins a loader instead of the alert icon while the line beside it reads Scoring…", () => {
    const { container } = renderWithIntl(
      <CandidateStatusIcon
        scoring
        status={{ kind: "eligibility", eligibility: "awaiting_judgement" }}
      />,
    );
    const loader = container.querySelector("svg.lucide-loader-circle");
    expect(loader).toHaveClass("animate-spin", "motion-reduce:animate-none");
    expect(loader).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("svg.lucide-circle-alert")).toBeNull();
  });

  it("keeps the alert icon, still, when the status is not scoring", () => {
    const { container } = renderWithIntl(
      <CandidateStatusIcon
        status={{ kind: "eligibility", eligibility: "awaiting_judgement" }}
      />,
    );
    expect(container.querySelector("svg.lucide-circle-alert")).not.toBeNull();
    expect(container.querySelector(".animate-spin")).toBeNull();
  });
});

describe("statusIsScoring", () => {
  const awaitingStatus: SourcingCandidateStatusView = {
    kind: "eligibility",
    eligibility: "awaiting_judgement",
  };
  const eligibleStatus: SourcingCandidateStatusView = {
    kind: "eligibility",
    eligibility: "eligible",
  };

  it.each([
    ["queued", true],
    ["running", true],
    ["evaluating", true],
    ["partially_completed", true],
    ["failed", false],
    ["cancelled", false],
    ["completed", false],
  ])(
    "reads an awaiting row in a %s run as scoring: %s",
    (runStatus, expected) => {
      expect(statusIsScoring(awaitingStatus, runStatus, false)).toBe(expected);
    },
  );

  it("reads an eligible row as scoring only while evaluating and not fully scored", () => {
    expect(statusIsScoring(eligibleStatus, "evaluating", false)).toBe(true);
    expect(statusIsScoring(eligibleStatus, "evaluating", true)).toBe(false);
    expect(statusIsScoring(eligibleStatus, "completed", false)).toBe(false);
    expect(statusIsScoring(eligibleStatus, "failed", false)).toBe(false);
  });

  it.each([
    { kind: "approved", reasonText: null },
    { kind: "rejected", reasonText: null },
    { kind: "undecided_eligible" },
    { kind: "also_in", alsoIn: alsoIn("approved") },
    { kind: "eligibility", eligibility: "suppressed" },
  ] as const)("does not read %j as scoring", (status) => {
    expect(statusIsScoring(status, "evaluating", false)).toBe(false);
  });

  it("agrees with the words CandidateStatus shows", () => {
    for (const runStatus of ["queued", "evaluating", "failed", "completed"]) {
      for (const fullyScored of [false, true]) {
        for (const status of [awaitingStatus, eligibleStatus]) {
          const { unmount } = renderWithIntl(
            <Status
              fullyScored={fullyScored}
              runStatus={runStatus}
              status={status}
            />,
          );
          expect(statusIsScoring(status, runStatus, fullyScored)).toBe(
            screen.getByTestId("status").textContent === "Scoring…",
          );
          unmount();
        }
      }
    }
  });
});
