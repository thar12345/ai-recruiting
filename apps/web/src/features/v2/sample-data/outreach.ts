import type { SampleRoleId } from "./shared";

/** The placeholders a template writes as `{name}`; each one has a message label. */
export const outreachVariables = [
  "first",
  "full",
  "candidateCompany",
  "role",
  "company",
  "sender",
  "ai",
] as const;

export type OutreachVariable = (typeof outreachVariables)[number];

export type OutreachTemplateStatus =
  "awaiting" | "approved" | "changesRequested";

export type OutreachStep = {
  readonly id: string;
  readonly waitDays: number;
  readonly subject: string;
  readonly body: readonly string[];
};

export type OutreachPreviewCandidate = {
  readonly id: string;
  readonly name: string;
  readonly firstName: string;
  readonly title: string;
  readonly company: string;
  readonly maskedEmail: string;
  readonly personalisedLine: string;
};

export type OutreachHeldMessage = {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly company: string;
  readonly step: number;
  readonly reason: string;
  readonly line: string;
};

export type OutreachTemplate = {
  /** The id of the role the template belongs to. */
  readonly id: SampleRoleId;
  readonly status: OutreachTemplateStatus;
  readonly version: number;
  readonly mailbox: string;
  readonly stats: { readonly contacted: number; readonly replied: number };
  readonly steps: readonly OutreachStep[];
  readonly candidates: readonly OutreachPreviewCandidate[];
  readonly held: readonly OutreachHeldMessage[];
};

/** Synthetic outreach templates, one per sample role that has a sequence. */
export const sampleOutreachTemplates: readonly OutreachTemplate[] = [
  {
    id: "ae",
    status: "awaiting",
    version: 1,
    mailbox: "you@northwind.provena-mail.example",
    stats: { contacted: 0, replied: 0 },
    steps: [
      {
        id: "ae-1",
        waitDays: 0,
        subject: "{role} at {company}",
        body: [
          "Hi {first},",
          "{ai}",
          "{company} builds sales analytics for B2B revenue teams, and its revenue team has doubled in 18 months. They're hiring a {role} to own mid-market deals, with uncapped commission and a fast promotion track.",
          "Would you be open to a quick call this week?",
          "{sender}",
        ],
      },
      {
        id: "ae-2",
        waitDays: 4,
        subject: "Re: {role} at {company}",
        body: [
          "Hi {first},",
          "Following up in case my last note got buried. Happy to share the comp range before a call if that helps.",
          "{sender}",
        ],
      },
      {
        id: "ae-3",
        waitDays: 6,
        subject: "Re: {role} at {company}",
        body: [
          "Hi {first},",
          "Last note from me. If the timing isn't right, I'd still be glad to stay in touch for later.",
          "{sender}",
        ],
      },
    ],
    candidates: [
      {
        id: "ae-daniel",
        name: "Daniel Reyes",
        firstName: "Daniel",
        title: "Senior Account Executive",
        company: "Quillpay",
        maskedEmail: "d•••@quillpay.example",
        personalisedLine:
          "Saw you've been closing mid-market fintech accounts at Quillpay since 2023, which is exactly the motion Northwind runs.",
      },
      {
        id: "ae-maya",
        name: "Maya Brooks",
        firstName: "Maya",
        title: "Account Executive",
        company: "Ledgerline",
        maskedEmail: "m•••@ledgerline.example",
        personalisedLine:
          "Your move from SMB into mid-market deals at Ledgerline caught my eye.",
      },
    ],
    held: [],
  },
  {
    id: "fe",
    status: "approved",
    version: 2,
    mailbox: "you@string.provena-mail.example",
    stats: { contacted: 33, replied: 9 },
    steps: [
      {
        id: "fe-1",
        waitDays: 0,
        subject: "Founding engineer at {company}",
        body: [
          "Hi {first},",
          "{ai}",
          "{company} builds AI agents for operations teams. As an early engineer you'd own a whole product area from day one, starting with the agent builder.",
          "Open to a 20-minute chat?",
          "{sender}",
        ],
      },
      {
        id: "fe-2",
        waitDays: 4,
        subject: "Re: Founding engineer at {company}",
        body: [
          "Hi {first},",
          "Quick follow-up. Happy to send the salary band and equity range first if that's useful.",
          "{sender}",
        ],
      },
      {
        id: "fe-3",
        waitDays: 6,
        subject: "Re: Founding engineer at {company}",
        body: [
          "Hi {first},",
          "I'll leave it here. If now isn't the moment, I'd like to keep in touch.",
          "{sender}",
        ],
      },
    ],
    candidates: [
      {
        id: "fe-priya",
        name: "Priya Raman",
        firstName: "Priya",
        title: "Senior Software Engineer",
        company: "Corvid Labs",
        maskedEmail: "p•••@corvid.example",
        personalisedLine:
          "Your work on Corvid Labs' TypeScript SDK is close to what String's team ships every week.",
      },
      {
        id: "fe-tom",
        name: "Tom Okafor",
        firstName: "Tom",
        title: "Product Engineer",
        company: "Quillpay",
        maskedEmail: "t•••@quillpay.example",
        personalisedLine:
          "The checkout SDK you shipped at Quillpay is the kind of end-to-end ownership this role needs.",
      },
    ],
    held: [
      {
        id: "fe-held-1",
        name: "Ben Carter",
        title: "Software Engineer",
        company: "Brightforge",
        step: 1,
        reason:
          "The personalised line mentions a conference talk the profile doesn't confirm.",
        line: "Loved your talk on streaming rendering at a London JavaScript meetup last month.",
      },
    ],
  },
  {
    id: "hod",
    status: "approved",
    version: 1,
    mailbox: "you@lumen.provena-mail.example",
    stats: { contacted: 41, replied: 11 },
    steps: [
      {
        id: "hod-1",
        waitDays: 0,
        subject: "Leading design at {company}",
        body: [
          "Hi {first},",
          "{ai}",
          "At {company}, design reports to the CEO and owns the roadmap with product. They're hiring a {role} to lead a growing team.",
          "Would you be up for a short call?",
          "{sender}",
        ],
      },
      {
        id: "hod-2",
        waitDays: 5,
        subject: "Re: Leading design at {company}",
        body: [
          "Hi {first},",
          "Bumping this in case it got lost. Glad to share more about the team first.",
          "{sender}",
        ],
      },
    ],
    candidates: [
      {
        id: "hod-lena",
        name: "Lena Vogt",
        firstName: "Lena",
        title: "Design Lead",
        company: "Tessellate",
        maskedEmail: "l•••@tessellate.example",
        personalisedLine:
          "Leading Tessellate's design team through two major launches stood out.",
      },
    ],
    held: [],
  },
];
