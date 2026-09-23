// Sample data: section 2 of the screen requirements. Signed-in CPL is Hayk.
import { pill, icon } from "./ui.mjs";

export const COUNTS = {
  interested: 2,
  notInterested: 1,
  other: 2,
  unmatched: 1,
};

/* ------------------------------------------------------------------ rows */

export const rows = {
  dana: (o = {}) => ({
    name: "Dana Fox",
    unread: true,
    time: "2h",
    snippet:
      "Thanks Sarah, this sounds interesting. What’s the comp band, and is it…",
    ...o,
  }),
  marcus: (o = {}) => ({
    name: "Marcus Webb",
    unread: true,
    time: "5h",
    snippet: "Hi again, has anything changed on the seniority side?",
    pill: ["info", "Reopened"],
    ...o,
  }),
  ken: (o = {}) => ({
    name: "Ken Ito",
    unread: true,
    time: "1d",
    snippet: "",
    pill: ["bad", "Content not available"],
    ...o,
  }),
  kenLabelled: (o = {}) => ({
    name: "Ken Ito",
    unread: true,
    time: "1d",
    snippet: "Thanks for the note — what does the team look like today?",
    pill: ["warn", "Needs a label"],
    ...o,
  }),
  amira: (o = {}) => ({
    name: "Amira Haddad",
    time: "1d",
    snippet: "Writing from my personal address — the work one is watched.",
    pill: ["info", "Different address"],
    ...o,
  }),
  lena: (o = {}) => ({
    name: "Lena Ortiz",
    unread: true,
    time: "6h",
    snippet: "Happy where I am, thanks.",
    ...o,
  }),
  tom: (o = {}) => ({
    name: "Tom Reyes",
    time: "2d",
    snippet: "Please take me off this list.",
    pill: ["info", "Stopping at provider…"],
    ...o,
  }),
  priya: (o = {}) => ({
    name: "Priya Shah",
    time: "4 Sep",
    snippet: "Sounds good — happy to speak to the founder this week.",
    pill: ["ok", "Submitted"],
    ...o,
  }),
  noah: (o = {}) => ({
    name: "Noah Brandt",
    time: "1 Sep",
    snippet:
      "Keen to hear more — I’ve been closing mid-market for three years.",
    pill: ["sec", "Declined"],
    ...o,
  }),
  patel: (o = {}) => ({
    name: "“J. Patel”",
    unread: true,
    time: "to sarah@ · 3h",
    snippet: "Re: Founding sales at Warp",
    pill: ["warn", "Unmatched"],
    ...o,
  }),
};

export const groups = {
  warpSdr: (rs) => ({ title: "Warp · Sr SDR", rows: rs }),
  warpAe: (rs) => ({ title: "Warp · Founding AE", rows: rs }),
  nimbus: (rs) => ({ title: "Nimbus Health · ML Engineer", rows: rs }),
};

export const defaultList = () => ({
  groups: [groups.warpSdr([rows.dana({ selected: true }), rows.marcus()])],
});

/* -------------------------------------------------------------- messages */

const SIG = ["Sarah Chen", "Head of Talent @ Warp"];

export const divider = (text, sub) =>
  `<div class="div">${text}</div>${sub ? `<div class="divsub">${sub}</div>` : ""}`;

export const collapseEarlier = (messages, count) => {
  let seen = 0;
  return messages.map((m) => {
    if (m.raw || seen >= count) return m;
    seen += 1;
    return { ...m, collapsed: true };
  });
};

export const danaMessages = (opts = {}) => [
  {
    dir: "out",
    from: "Sarah Chen",
    meta: "sarah@warpcareers.com · 2 Sep · Step 1 of 3",
    body: [
      "Hi Dana, I’m building out the founding sales team at Warp and your outbound work at Plaid stood out. We’re hiring one Senior SDR to own top of funnel end to end.",
    ],
    sig: SIG,
  },
  {
    dir: "out",
    from: "Sarah Chen",
    meta: "sarah@warpcareers.com · 3 Sep · Step 2 of 3",
    body: [
      "Floating this back up, Dana. Happy to walk you through how the team is set up before you decide anything.",
    ],
    sig: SIG,
  },
  {
    dir: "out",
    from: "Sarah Chen",
    meta: "sarah@warpcareers.com · 4 Sep · Step 3 of 3",
    body: [
      "Last note from me, Dana. If the timing is wrong I’ll leave it there — the door stays open.",
    ],
    sig: SIG,
  },
  { raw: divider("Sequence stopped on reply · 4 Sep") },
  {
    dir: "in",
    from: "Dana Fox",
    meta: "4 Sep, 11:02",
    body: [
      "Thanks Sarah, this sounds interesting. What’s the comp band, and is it remote? Happy to chat this week.",
    ],
    quoted: true,
    ...(opts.replyExtra ?? {}),
  },
];

export const danaThread = (o = {}) => ({
  initials: "DF",
  subject: "Founding sales at Warp",
  name: "Dana Fox",
  pills: [["sec", "Email"]],
  meta: 'SDR II at Plaid · <a href="#">Warp, Sr SDR</a>',
  label: { value: "Interested", desc: "Set by the assistant" },
  messages: collapseEarlier(danaMessages(), 2),
  banners: [
    [
      "info",
      "Labelled Interested by the assistant: asks about comp and availability, wants to talk this week.",
    ],
  ],
  actions: { buttons: {} },
  ...o,
});

export const marcusThread = (o = {}) => ({
  initials: "MW",
  subject: "Founding sales at Warp",
  name: "Marcus Webb",
  pills: [["sec", "Email"]],
  meta: 'AE at Gusto · <a href="#">Warp, Sr SDR</a>',
  label: { value: "Interested", desc: "Set by the assistant" },
  messages: [
    {
      dir: "out",
      from: "Sarah Chen",
      meta: "sarah@warpcareers.com · 18 Aug · Step 1 of 3",
      body: [
        "Hi Marcus, Warp is hiring one Senior SDR to own outbound end to end. Given what you’ve built at Gusto I wanted to put it in front of you.",
      ],
      sig: SIG,
    },
    {
      dir: "in",
      from: "Marcus Webb",
      meta: "20 Aug, 09:14",
      body: [
        "Interested — what does the ramp look like, and who would I report to?",
      ],
    },
    { raw: divider("Sequence stopped on reply · 20 Aug") },
    {
      dir: "in",
      from: "Marcus Webb",
      meta: "4 Sep, 08:31",
      body: [
        "Hi again, has anything changed on the seniority side? Still keen if so.",
      ],
    },
  ],
  banners: [
    [
      "info",
      "Closed as Declined by Hayk on 22 Aug: too senior. Reopened because Marcus wrote again.",
    ],
  ],
  actions: { buttons: {} },
  ...o,
});

export const kenThread = (o = {}) => ({
  initials: "KI",
  subject: "ML engineering at Nimbus Health",
  name: "Ken Ito",
  pills: [["sec", "Email"]],
  meta: 'ML Engineer at Scale · <a href="#">Nimbus Health, ML Engineer</a>',
  label: {
    value: "Other",
    desc: "Waiting for the message content",
    disabled: true,
  },
  messages: [
    {
      dir: "out",
      from: "Maya Lin",
      meta: "maya@nimbushealthtalent.com · 3 Sep · Step 1 of 2",
      body: [
        "Hi Ken, Nimbus Health is hiring its second ML engineer to take clinical models from prototype into production. Worth a conversation?",
      ],
      sig: ["Maya Lin", "Head of Talent @ Nimbus Health"],
    },
    { raw: divider("Sequence stopped on reply · 3 Sep") },
    { dir: "in", from: "Ken Ito", meta: "3 Sep, 17:20", none: true },
  ],
  banners: [
    [
      "warn",
      "Waiting for the message content. Classification will run when it arrives.",
    ],
  ],
  actions: { buttons: {} },
  ...o,
});

export const lenaThread = (o = {}) => ({
  initials: "LO",
  subject: "ML engineering at Nimbus Health",
  name: "Lena Ortiz",
  pills: [["sec", "Email"]],
  meta: 'Staff MLE at Anthropic · <a href="#">Nimbus Health, ML Engineer</a>',
  label: { value: "Not interested", desc: "Set by the assistant" },
  messages: [
    {
      dir: "out",
      from: "Maya Lin",
      meta: "maya@nimbushealthtalent.com · 2 Sep · Step 1 of 2",
      body: [
        "Hi Lena, Nimbus Health is hiring an ML engineer to own clinical models end to end. Open to hearing about it?",
      ],
      sig: ["Maya Lin", "Head of Talent @ Nimbus Health"],
    },
    { raw: divider("Sequence stopped on reply · 4 Sep") },
    {
      dir: "in",
      from: "Lena Ortiz",
      meta: "4 Sep, 07:48",
      body: ["Happy where I am, thanks."],
    },
  ],
  banners: [
    [
      "info",
      "Labelled Not interested by the assistant: says they are happy in their current role and gives no opening.",
    ],
  ],
  actions: { buttons: {} },
  ...o,
});

export const amiraThread = (o = {}) => ({
  initials: "AH",
  subject: "Founding sales at Warp",
  name: "Amira Haddad",
  pills: [["sec", "Email"]],
  meta: 'SDR at Deel · <a href="#">Warp, Sr SDR</a>',
  label: { value: "Other", desc: "Set by the assistant" },
  messages: [
    {
      dir: "out",
      from: "Sarah Chen",
      meta: "sarah@warpcareers.com · 2 Sep · Step 1 of 3",
      body: [
        "Hi Amira, Warp is hiring one Senior SDR to own outbound end to end, and your work at Deel stood out.",
      ],
      sig: SIG,
    },
    { raw: divider("Sequence stopped on reply · 3 Sep") },
    {
      dir: "in",
      from: "Amira Haddad",
      meta: "amira.haddad.home@gmail.com · 3 Sep, 16:40",
      pills: [["info", "Different address"]],
      body: [
        "Writing from my personal address — the work one is watched. Interested, though I’d want to understand the base before anything else.",
      ],
    },
  ],
  banners: [],
  actions: { buttons: {} },
  ...o,
});

export const tomThread = (o = {}) => ({
  initials: "TR",
  subject: "Founding sales at Warp",
  name: "Tom Reyes",
  pills: [["sec", "Email"]],
  meta: 'AE at Brex · <a href="#">Warp, Sr SDR</a>',
  label: { value: "Not interested", desc: "Set by Hayk · 4 Sep" },
  messages: [
    {
      dir: "out",
      from: "Sarah Chen",
      meta: "sarah@warpcareers.com · 1 Sep · Step 1 of 3",
      body: [
        "Hi Tom, Warp is hiring one Senior SDR to own outbound end to end.",
      ],
      sig: SIG,
    },
    { raw: divider("Sequence stopped on reply · 2 Sep") },
    {
      dir: "in",
      from: "Tom Reyes",
      meta: "2 Sep, 13:05",
      body: ["Please take me off this list."],
    },
  ],
  banners: [],
  actions: {
    closed: {
      pill: ["bad", "Not interested"],
      text: "Not interested · Hayk · 2 Sep · not looking; asked to be taken off the list",
    },
  },
  ...o,
});

export const priyaThread = (o = {}) => ({
  initials: "PS",
  subject: "Founding AE at Warp",
  name: "Priya Shah",
  pills: [["sec", "Email"]],
  meta: 'SDR at Ramp · <a href="#">Warp, Founding AE</a>',
  label: { value: "Interested", desc: "Set by the assistant" },
  messages: [
    {
      dir: "out",
      from: "Sarah Chen",
      meta: "sarah@warphiring.com · 1 Sep · Step 1 of 3",
      body: [
        "Hi Priya, Warp is hiring a founding AE to build the sales motion from zero. Your ramp at Ramp is exactly the shape we’re after.",
      ],
      sig: SIG,
    },
    { raw: divider("Sequence stopped on reply · 3 Sep") },
    {
      dir: "in",
      from: "Priya Shah",
      meta: "3 Sep, 15:22",
      body: ["Sounds good — happy to speak to the founder this week."],
    },
  ],
  banners: [
    [
      "ok",
      "Submitted by Hayk on 4 Sep · Awaiting client delivery.",
      "View note",
    ],
  ],
  actions: {
    closed: {
      pill: ["ok", "Submitted"],
      text: "Submitted by Hayk · 4 Sep · awaiting client delivery",
    },
  },
  ...o,
});

export const patelThread = (o = {}) => ({
  initials: "JP",
  subject: "Re: Founding sales at Warp",
  toLabel: "sarah@warpcareers.com",
  name: "“J. Patel” · jpatel.personal@gmail.com",
  pills: [["warn", "Unmatched"]],
  meta: "Replied to sarah@warpcareers.com · Warp, Sr SDR · 6 Sep",
  label: { hidden: true },
  messages: [
    {
      dir: "in",
      from: "“J. Patel”",
      meta: "jpatel.personal@gmail.com · 6 Sep, 10:48",
      body: [
        "This came through to an address I barely read, so I’m answering from my own. Which role is this for, and is it still open?",
      ],
    },
  ],
  banners: [
    [
      "warn",
      "Instantly could not tie this reply to anyone we wrote to. Link it to the right candidate, or mark it as not a candidate.",
    ],
  ],
  actions: null,
  ...o,
});

/* ------------------------------------------------------------ link card */

export const linkCard = ({ query = "patel", results = true } = {}) => `
<div class="banners" style="padding-top:0">
  <div class="card" style="box-shadow:0 0 0 1px color-mix(in oklch,var(--foreground) 10%,transparent)">
    <div><h3>Link to a candidate</h3><div class="desc">Searching published candidates on Sr SDR at Warp.</div></div>
    <span class="inp val" style="width:100%">${icon.search}<span>${query}</span></span>
    ${
      results
        ? `<div style="display:flex;flex-direction:column;gap:.5rem">
      <div class="linkrow"><span class="avatar">JP</span><span class="who"><b>Jay Patel</b><span>AE at Notion · we wrote to jay.patel@hey.com</span></span><span class="btn out sm">Link</span></div>
      <div class="linkrow"><span class="avatar">AP</span><span class="who"><b>Anjali Patel</b><span>SDR at Airtable · we wrote to anjali.patel@fastmail.com</span></span><span class="btn out sm">Link</span></div>
    </div>`
        : `<div class="fielddesc">No published candidate on this Role matches “${query}”.</div>`
    }
  </div>
</div>`;

export const notACandidateFooter = `<footer class="actions" aria-label="Decisions"><span class="btn out">Not a candidate</span></footer>`;

export const base = (o = {}) => ({
  vp: "desktop",
  counts: { ...COUNTS },
  activeTab: "interested",
  controls: { scope: "My roles" },
  list: defaultList(),
  thread: danaThread(),
  badge: 5,
  focus: [],
  ...o,
});

export { pill };
