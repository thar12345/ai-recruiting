import type { SampleCompanyId, SampleRoleId } from "./shared";

/**
 * Synthetic connector records for the /v2 MCP screen. Nothing here is read
 * from a client's assistant, and nothing is written back: a pull on the screen
 * only changes client state.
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

/** The day the preview treats as today, matching the Database sample data. */
export const sampleMcpToday = at(2026, 11, 27);

export type McpAssistant = "claude" | "chatgpt";

/** A Brain is kept per company ("company") and per role (the role's id). */
export type McpFocusKey = "company" | SampleRoleId;

export type McpCompanySectionKey =
  | "whatTheyDo"
  | "customers"
  | "competitors"
  | "technology"
  | "stageAndFunding"
  | "momentum"
  | "team"
  | "sellingPoints";

export type McpRoleSectionKey =
  | "mustHaves"
  | "niceToHaves"
  | "antiPatterns"
  | "targetCompanies"
  | "seniority"
  | "location"
  | "salaryBand"
  | "sellingPoints";

export type McpSectionKey = McpCompanySectionKey | McpRoleSectionKey;

export type McpSourceType = "doc" | "transcript" | "slack" | "web" | "orgChart";

export type McpSourceKind =
  "document" | "jobDescription" | "transcript" | "slackThread" | "orgChart";

/** One raw item the connector pulled. Only its title and origin are held. */
export type McpPulledSource = Readonly<{
  id: string;
  title: string;
  /** The assistant's system and folder, such as "Google Drive · Hiring". */
  origin: string;
  kind: McpSourceKind;
  pulledOn: string;
  /** The Brains this source can feed. */
  focuses: readonly McpFocusKey[];
}>;

export type McpBrainItem = Readonly<{
  id: string;
  text: string;
  /** Null for a public web page: it did not come through the connector. */
  sourceId: string | null;
  sourceType: McpSourceType;
  citation: string;
}>;

export type McpBrainSection<Key extends McpSectionKey = McpSectionKey> =
  Readonly<{
    key: Key;
    items: readonly McpBrainItem[];
  }>;

export type McpBrain = Readonly<{
  version: number;
  /** Null once a pull in this browser session has updated the Brain. */
  updatedAt: string | null;
  updatedVia?: "kickoffCall";
  sections: readonly McpBrainSection[];
}>;

export type McpConnector =
  | Readonly<{
      status: "active" | "inactive";
      assistant: McpAssistant;
      connectedBy: Readonly<{ name: string; title: string }>;
      connectedOn: string;
      /** Null once a pull in this browser session is the latest one. */
      lastPullAt: string | null;
      requestsThisWeek: number;
      reachableSources: readonly string[];
      /** Set on an inactive connector: when the assistant removed access. */
      removedOn: string | null;
    }>
  | Readonly<{
      status: "notConnected";
      assistant: null;
      invite: Readonly<{ sentOn: string; email: string }>;
    }>;

export type McpCompanyRecord = Readonly<{
  companyId: SampleCompanyId;
  connectorUrl: string;
  connector: McpConnector;
  companyBrain: McpBrain | null;
  roleBrains: Readonly<Partial<Record<SampleRoleId, McpBrain>>>;
  sources: readonly McpPulledSource[];
}>;

function connectorUrl(companyId: SampleCompanyId): string {
  return `mcp.provena.example/c/${companyId}`;
}

const stringRecord: McpCompanyRecord = {
  companyId: "string",
  connectorUrl: connectorUrl("string"),
  connector: {
    status: "active",
    assistant: "claude",
    connectedBy: { name: "Maya Chen", title: "Head of Talent" },
    connectedOn: at(2026, 9, 2),
    lastPullAt: at(2026, 11, 25, 6, 10),
    requestsThisWeek: 14,
    reachableSources: ["Google Drive", "Slack", "Gmail", "Notion"],
    removedOn: null,
  },
  companyBrain: {
    version: 4,
    updatedAt: at(2026, 11, 25, 6, 12),
    sections: [
      {
        key: "whatTheyDo",
        items: [
          {
            id: "string-company-what-1",
            text: "AI agents that run back-office workflows for operations teams",
            sourceId: "string-company-overview",
            sourceType: "doc",
            citation: "Company overview.pdf",
          },
          {
            id: "string-company-what-2",
            text: "Agent builder lets ops leads design workflows without engineers",
            sourceId: null,
            sourceType: "web",
            citation: "string.example/product",
          },
        ],
      },
      {
        key: "customers",
        items: [
          {
            id: "string-company-customers-1",
            text: "40 mid-market logistics and insurance companies",
            sourceId: "string-board-update",
            sourceType: "doc",
            citation: "Board update, Oct 2026",
          },
        ],
      },
      {
        key: "competitors",
        items: [
          {
            id: "string-company-competitors-1",
            text: "Competes with in-house RPA teams and two seed-stage agent startups",
            sourceId: "string-kickoff-call",
            sourceType: "transcript",
            citation: "Kickoff call, 2 Sep · 14:20",
          },
        ],
      },
      {
        key: "technology",
        items: [
          {
            id: "string-company-technology-1",
            text: "TypeScript, React and Node on AWS; Postgres; models via API",
            sourceId: "string-eng-stack",
            sourceType: "slack",
            citation: "#eng · pinned stack message",
          },
        ],
      },
      {
        key: "stageAndFunding",
        items: [
          {
            id: "string-company-funding-1",
            text: "Seed, $6M, June 2026",
            sourceId: null,
            sourceType: "web",
            citation: "TechCrunch, 18 Jun 2026",
          },
        ],
      },
      {
        key: "momentum",
        items: [
          {
            id: "string-company-momentum-1",
            text: "Revenue tripled since the seed round",
            sourceId: "string-board-update",
            sourceType: "doc",
            citation: "Board update, Oct 2026",
          },
          {
            id: "string-company-momentum-2",
            text: "Headcount 9 → 14 in six months",
            sourceId: "string-org-chart",
            sourceType: "orgChart",
            citation: "Org chart, Nov 2026",
          },
        ],
      },
      {
        key: "team",
        items: [
          {
            id: "string-company-team-1",
            text: "14 people; 6 engineers reporting to the CTO",
            sourceId: "string-org-chart",
            sourceType: "orgChart",
            citation: "Org chart, Nov 2026",
          },
        ],
      },
      {
        key: "sellingPoints",
        items: [
          {
            id: "string-company-selling-1",
            text: "Own a whole product area from day one",
            sourceId: "string-kickoff-call",
            sourceType: "transcript",
            citation: "Kickoff call, 2 Sep · 31:05",
          },
          {
            id: "string-company-selling-2",
            text: "EMI options and 30 days holiday",
            sourceId: "string-benefits-overview",
            sourceType: "doc",
            citation: "Benefits overview",
          },
        ],
      },
    ],
  },
  roleBrains: {
    fe: {
      version: 3,
      updatedAt: at(2026, 11, 18),
      updatedVia: "kickoffCall",
      sections: [
        {
          key: "mustHaves",
          items: [
            {
              id: "string-fe-must-1",
              text: "Shipped production TypeScript in a product team",
              sourceId: "string-kickoff-call",
              sourceType: "transcript",
              citation: "Kickoff call, 2 Sep · 12:44",
            },
            {
              id: "string-fe-must-2",
              text: "Early-stage startup experience",
              sourceId: "string-kickoff-call",
              sourceType: "transcript",
              citation: "Kickoff call, 2 Sep · 13:10",
            },
            {
              id: "string-fe-must-3",
              text: "Owns features end to end",
              sourceId: "string-fe-jd",
              sourceType: "doc",
              citation: "Founding Engineer JD",
            },
          ],
        },
        {
          key: "niceToHaves",
          items: [
            {
              id: "string-fe-nice-1",
              text: "Payments or fintech background",
              sourceId: "string-kickoff-call",
              sourceType: "transcript",
              citation: "Kickoff call, 2 Sep · 15:02",
            },
          ],
        },
        {
          key: "antiPatterns",
          items: [
            {
              id: "string-fe-anti-1",
              text: "Agency or consulting only",
              sourceId: "string-hiring-thread",
              sourceType: "slack",
              citation: "#hiring · thread with the CTO, 3 Sep",
            },
          ],
        },
        {
          key: "targetCompanies",
          items: [
            {
              id: "string-fe-target-1",
              text: "Developer tools and payments startups in London",
              sourceId: "string-kickoff-call",
              sourceType: "transcript",
              citation: "Kickoff call, 2 Sep · 18:30",
            },
          ],
        },
        {
          key: "seniority",
          items: [
            {
              id: "string-fe-seniority-1",
              text: "3–8 years of experience",
              sourceId: "string-fe-jd",
              sourceType: "doc",
              citation: "Founding Engineer JD",
            },
          ],
        },
        {
          key: "location",
          items: [
            {
              id: "string-fe-location-1",
              text: "Hybrid, Tuesday to Thursday in the London office",
              sourceId: "string-kickoff-call",
              sourceType: "transcript",
              citation: "Kickoff call, 2 Sep · 22:15",
            },
          ],
        },
        {
          key: "salaryBand",
          items: [
            {
              id: "string-fe-salary-1",
              text: "£90k–£110k base plus EMI options",
              sourceId: "string-comp-bands",
              sourceType: "doc",
              citation: "Comp bands 2026.xlsx",
            },
          ],
        },
        {
          key: "sellingPoints",
          items: [
            {
              id: "string-fe-selling-1",
              text: "Owns the agent builder from day one",
              sourceId: "string-kickoff-call",
              sourceType: "transcript",
              citation: "Kickoff call, 2 Sep · 31:05",
            },
          ],
        },
      ],
    },
    pe: {
      version: 2,
      updatedAt: at(2026, 11, 12),
      sections: [
        {
          key: "mustHaves",
          items: [
            {
              id: "string-pe-must-1",
              text: "Shipped a user-facing feature end to end",
              sourceId: "string-pe-jd",
              sourceType: "doc",
              citation: "Product Engineer JD",
            },
          ],
        },
        {
          key: "niceToHaves",
          items: [
            {
              id: "string-pe-nice-1",
              text: "Has worked on a design system",
              sourceId: "string-kickoff-call",
              sourceType: "transcript",
              citation: "Kickoff call, 2 Sep · 20:40",
            },
          ],
        },
        {
          key: "salaryBand",
          items: [
            {
              id: "string-pe-salary-1",
              text: "£75k–£95k base plus EMI options",
              sourceId: "string-comp-bands",
              sourceType: "doc",
              citation: "Comp bands 2026.xlsx",
            },
          ],
        },
      ],
    },
  },
  sources: [
    {
      id: "string-company-overview",
      title: "Company overview.pdf",
      origin: "Google Drive · Leadership",
      kind: "document",
      pulledOn: at(2026, 9, 2),
      focuses: ["company"],
    },
    {
      id: "string-board-update",
      title: "Board update, Oct 2026",
      origin: "Google Drive · Board",
      kind: "document",
      pulledOn: at(2026, 11, 4),
      focuses: ["company"],
    },
    {
      id: "string-org-chart",
      title: "Org chart, Nov 2026",
      origin: "Notion · Team",
      kind: "orgChart",
      pulledOn: at(2026, 11, 25),
      focuses: ["company"],
    },
    {
      id: "string-eng-stack",
      title: "#eng pinned stack message",
      origin: "Slack",
      kind: "slackThread",
      pulledOn: at(2026, 9, 3),
      focuses: ["company"],
    },
    {
      id: "string-fe-jd",
      title: "Founding Engineer JD",
      origin: "Google Drive · Hiring",
      kind: "jobDescription",
      pulledOn: at(2026, 9, 2),
      focuses: ["fe"],
    },
    {
      id: "string-pe-jd",
      title: "Product Engineer JD",
      origin: "Google Drive · Hiring",
      kind: "jobDescription",
      pulledOn: at(2026, 11, 12),
      focuses: ["pe"],
    },
    {
      id: "string-kickoff-call",
      title: "Kickoff call, 2 Sep",
      origin: "Gmail · Meet recording",
      kind: "transcript",
      pulledOn: at(2026, 9, 2),
      focuses: ["company", "fe", "pe"],
    },
    {
      id: "string-hiring-thread",
      title: "#hiring thread with the CTO",
      origin: "Slack",
      kind: "slackThread",
      pulledOn: at(2026, 9, 3),
      focuses: ["fe"],
    },
    {
      id: "string-benefits-overview",
      title: "Benefits overview",
      origin: "Notion · People",
      kind: "document",
      pulledOn: at(2026, 9, 2),
      focuses: ["company"],
    },
    {
      id: "string-comp-bands",
      title: "Comp bands 2026.xlsx",
      origin: "Google Drive · People",
      kind: "document",
      pulledOn: at(2026, 11, 18),
      focuses: ["fe", "pe"],
    },
  ],
};

const northwindRecord: McpCompanyRecord = {
  companyId: "northwind",
  connectorUrl: connectorUrl("northwind"),
  connector: {
    status: "active",
    assistant: "chatgpt",
    connectedBy: { name: "Leo Park", title: "VP Sales" },
    connectedOn: at(2026, 10, 9),
    lastPullAt: at(2026, 11, 27, 5, 48),
    requestsThisWeek: 6,
    reachableSources: ["Google Drive", "Slack", "HubSpot"],
    removedOn: null,
  },
  companyBrain: {
    version: 2,
    updatedAt: at(2026, 11, 27, 5, 52),
    sections: [
      {
        key: "whatTheyDo",
        items: [
          {
            id: "northwind-company-what-1",
            text: "Sales analytics for B2B revenue teams",
            sourceId: null,
            sourceType: "web",
            citation: "northwind.example",
          },
        ],
      },
      {
        key: "stageAndFunding",
        items: [
          {
            id: "northwind-company-funding-1",
            text: "Series B, $40M, March 2026",
            sourceId: null,
            sourceType: "web",
            citation: "Northwind press release",
          },
        ],
      },
      {
        key: "momentum",
        items: [
          {
            id: "northwind-company-momentum-1",
            text: "Revenue team doubled in 18 months",
            sourceId: "northwind-kickoff-deck",
            sourceType: "doc",
            citation: "Sales kickoff deck",
          },
        ],
      },
      {
        key: "sellingPoints",
        items: [
          {
            id: "northwind-company-selling-1",
            text: "Uncapped commission and a fast promotion track",
            sourceId: "northwind-intake-call",
            sourceType: "transcript",
            citation: "Intake call, 9 Oct · 08:40",
          },
        ],
      },
    ],
  },
  roleBrains: {
    ae: {
      version: 1,
      updatedAt: at(2026, 10, 10),
      sections: [
        {
          key: "mustHaves",
          items: [
            {
              id: "northwind-ae-must-1",
              text: "Closed six-figure B2B software deals",
              sourceId: "northwind-ae-jd",
              sourceType: "doc",
              citation: "Senior Account Executive JD",
            },
          ],
        },
        {
          key: "sellingPoints",
          items: [
            {
              id: "northwind-ae-selling-1",
              text: "Uncapped commission and a fast promotion track",
              sourceId: "northwind-intake-call",
              sourceType: "transcript",
              citation: "Intake call, 9 Oct · 08:40",
            },
          ],
        },
      ],
    },
  },
  sources: [
    {
      id: "northwind-kickoff-deck",
      title: "Sales kickoff deck",
      origin: "Google Drive · Sales",
      kind: "document",
      pulledOn: at(2026, 10, 9),
      focuses: ["company"],
    },
    {
      id: "northwind-intake-call",
      title: "Intake call, 9 Oct",
      origin: "Google Drive · Recordings",
      kind: "transcript",
      pulledOn: at(2026, 10, 9),
      focuses: ["company", "ae"],
    },
    {
      id: "northwind-ae-jd",
      title: "Senior Account Executive JD",
      origin: "Google Drive · Hiring",
      kind: "jobDescription",
      pulledOn: at(2026, 10, 10),
      focuses: ["ae"],
    },
  ],
};

const lumenRecord: McpCompanyRecord = {
  companyId: "lumen",
  connectorUrl: connectorUrl("lumen"),
  connector: {
    status: "inactive",
    assistant: "claude",
    connectedBy: { name: "Mira Hale", title: "VP Product" },
    connectedOn: at(2026, 7, 14),
    lastPullAt: at(2026, 11, 20, 11, 3),
    requestsThisWeek: 0,
    reachableSources: ["Google Drive", "Linear"],
    removedOn: at(2026, 11, 21),
  },
  companyBrain: {
    version: 6,
    updatedAt: at(2026, 11, 20, 11, 5),
    sections: [
      {
        key: "whatTheyDo",
        items: [
          {
            id: "lumen-company-what-1",
            text: "Health analytics for hospital operations",
            sourceId: "lumen-one-pager",
            sourceType: "doc",
            citation: "Lumen one-pager",
          },
        ],
      },
      {
        key: "team",
        items: [
          {
            id: "lumen-company-team-1",
            text: "4 product designers with no design lead today",
            sourceId: "lumen-org-chart",
            sourceType: "orgChart",
            citation: "Org chart, Oct 2026",
          },
        ],
      },
      {
        key: "sellingPoints",
        items: [
          {
            id: "lumen-company-selling-1",
            text: "First design leader, reporting to the VP Product",
            sourceId: "lumen-kickoff-call",
            sourceType: "transcript",
            citation: "Kickoff call, 14 Jul · 05:12",
          },
        ],
      },
    ],
  },
  roleBrains: {
    hod: {
      version: 2,
      updatedAt: at(2026, 11, 20),
      sections: [
        {
          key: "mustHaves",
          items: [
            {
              id: "lumen-hod-must-1",
              text: "Has led a design team of 3 or more",
              sourceId: "lumen-kickoff-call",
              sourceType: "transcript",
              citation: "Kickoff call, 14 Jul · 09:40",
            },
          ],
        },
        {
          key: "location",
          items: [
            {
              id: "lumen-hod-location-1",
              text: "Remote within the EU",
              sourceId: "lumen-hod-jd",
              sourceType: "doc",
              citation: "Head of Design JD",
            },
          ],
        },
      ],
    },
  },
  sources: [
    {
      id: "lumen-one-pager",
      title: "Lumen one-pager",
      origin: "Google Drive · Company",
      kind: "document",
      pulledOn: at(2026, 7, 14),
      focuses: ["company"],
    },
    {
      id: "lumen-org-chart",
      title: "Org chart, Oct 2026",
      origin: "Linear · Team",
      kind: "orgChart",
      pulledOn: at(2026, 11, 20),
      focuses: ["company"],
    },
    {
      id: "lumen-kickoff-call",
      title: "Kickoff call, 14 Jul",
      origin: "Google Drive · Recordings",
      kind: "transcript",
      pulledOn: at(2026, 7, 14),
      focuses: ["company", "hod"],
    },
    {
      id: "lumen-hod-jd",
      title: "Head of Design JD",
      origin: "Google Drive · Hiring",
      kind: "jobDescription",
      pulledOn: at(2026, 7, 14),
      focuses: ["hod"],
    },
  ],
};

const harborRecord: McpCompanyRecord = {
  companyId: "harbor",
  connectorUrl: connectorUrl("harbor"),
  connector: {
    status: "notConnected",
    assistant: null,
    invite: { sentOn: at(2026, 11, 26), email: "ops@harbor.example" },
  },
  companyBrain: null,
  roleBrains: {},
  sources: [],
};

export const sampleMcpRecords: Readonly<
  Record<SampleCompanyId, McpCompanyRecord>
> = {
  string: stringRecord,
  northwind: northwindRecord,
  lumen: lumenRecord,
  harbor: harborRecord,
};

/** One Brain item a pull adds, to the Brain of `focus`. */
export type McpPullItem = Readonly<{
  focus: McpFocusKey;
  sectionKey: McpSectionKey;
  item: McpBrainItem;
}>;

export type McpPullDelta = Readonly<{
  sources: readonly McpPulledSource[];
  items: readonly McpPullItem[];
}>;

/**
 * What a fresh pull brings back. Only String has anything new; a second pull,
 * and a pull for any other company, comes back with nothing new.
 */
export const sampleMcpPullDeltas: Readonly<
  Partial<Record<SampleCompanyId, McpPullDelta>>
> = {
  string: {
    sources: [
      {
        id: "string-hiring-thread-27-nov",
        title: "#hiring thread with the CTO, 27 Nov",
        origin: "Slack",
        kind: "slackThread",
        pulledOn: sampleMcpToday,
        focuses: ["fe"],
      },
      {
        id: "string-announcements-27-nov",
        title: "#announcements, 27 Nov",
        origin: "Slack",
        kind: "slackThread",
        pulledOn: sampleMcpToday,
        focuses: ["company"],
      },
    ],
    items: [
      {
        focus: "fe",
        sectionKey: "niceToHaves",
        item: {
          id: "string-fe-nice-2",
          text: "Experience building workflow or agent tooling",
          sourceId: "string-hiring-thread-27-nov",
          sourceType: "slack",
          citation: "#hiring · thread with the CTO, 27 Nov",
        },
      },
      {
        focus: "company",
        sectionKey: "momentum",
        item: {
          id: "string-company-momentum-3",
          text: "Signed two enterprise logistics customers in November",
          sourceId: "string-announcements-27-nov",
          sourceType: "slack",
          citation: "#announcements · 27 Nov",
        },
      },
    ],
  },
};
