// Sections A–F.
import { icon } from "./ui.mjs";
import * as D from "./data.mjs";

const DESK = { w: 1440, h: 936 };
const TAB = { w: 768, h: 1060 };
const PHONE = { w: 390, h: 880 };

export const ab = (o) => ({ ...DESK, theme: "light", scale: 1, ...o });

const filterSheet = `<div class="ovl" style="padding:0;align-items:stretch;justify-content:flex-end">
  <div style="width:78%;background:var(--popover);display:flex;flex-direction:column;gap:1rem;padding:1rem">
    <div style="display:flex;align-items:center;gap:.5rem"><span class="dlgtitle" style="flex:1">Filter</span><span class="icobtn">${icon.x}</span></div>
    <div><span class="fieldlab">Roles</span><span class="sel" style="width:100%;justify-content:space-between"><span>My roles</span>${icon.chevronDown}</span></div>
    <div><span class="fieldlab">Company or Role</span><span class="sel ph" style="width:100%;justify-content:space-between"><span>All Companies</span>${icon.chevronDown}</span></div>
    <div><span class="fieldlab">Search</span><span class="inp" style="width:100%">${icon.search}<span>Search by name or email</span></span></div>
    <span class="check"><span class="cbox"></span><span>Show closed</span></span>
  </div>
</div>`;

const backBar = (label) =>
  `<div style="flex:none;display:flex;align-items:center;gap:.5rem;padding:.5rem .75rem;border-bottom:1px solid var(--border);background:var(--card)"><span class="btn ghost sm">${icon.back}<span>Reply list</span></span><span class="fielddesc" style="margin-left:auto">${label}</span></div>`;

export const statesA = [
  /* ------------------------------------------------ A. tabs and controls */
  ab({
    file: "Main",
    page: "pA",
    id: "TS1",
    title: "Default",
    meta: "Whole screen · 1440 · Light",
    spec: D.base(),
  }),
  ab({
    file: "TS1 dark",
    page: "pA",
    id: "TS1",
    title: "Default · dark",
    meta: "Whole screen · 1440 · Dark",
    theme: "dark",
    spec: D.base(),
  }),
  ab({
    ...TAB,
    file: "TS1 768",
    page: "pA",
    id: "TS1",
    title: "Default · 768",
    meta: "Stacked panes · list view · Filter collapsed",
    spec: D.base({ vp: "768", stackView: "list" }),
  }),
  ab({
    ...PHONE,
    file: "TS1 390",
    page: "pA",
    id: "TS1",
    title: "Default · 390 · Filter sheet",
    meta: "Stacked panes · Filter sheet open",
    spec: D.base({ vp: "390", stackView: "list", overlay: filterSheet }),
  }),
  ab({
    file: "TS2",
    page: "pA",
    id: "TS2",
    title: "Filtered",
    meta: "Affected: tab bar and controls",
    spec: D.base({
      focus: ["tabs"],
      counts: { interested: 2, notInterested: null, other: 1, unmatched: 1 },
      controls: { scope: "My roles", companyChip: "Warp" },
    }),
  }),
  ab({
    file: "TS3",
    page: "pA",
    id: "TS3",
    title: "Searching, no results",
    meta: "Affected: tab bar, controls and list",
    spec: D.base({
      focus: ["tabs", "list"],
      counts: {
        interested: null,
        notInterested: null,
        other: null,
        unmatched: null,
      },
      controls: { scope: "My roles", search: "zhang" },
      list: {
        mode: "empty",
        title: "No threads match “zhang” in Interested.",
        sub: "",
        link: "Clear search",
      },
      thread: { mode: "select" },
    }),
  }),
  ab({
    file: "TS4",
    page: "pA",
    id: "TS4",
    title: "Show closed on",
    meta: "Affected: controls and list · counts unchanged",
    spec: D.base({
      focus: ["tabs", "list"],
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.warpSdr([D.rows.dana({ selected: true }), D.rows.marcus()]),
          D.groups.warpAe([D.rows.priya()]),
        ],
      },
    }),
  }),

  /* --------------------------------------------------- B. list and rows */
  ab({
    file: "TS5",
    page: "pB",
    id: "TS5",
    title: "Unread row",
    meta: "Affected: list · Dana Fox, dot and bold name, no pill",
    spec: D.base({ focus: ["list"] }),
  }),
  ab({
    file: "TS6",
    page: "pB",
    id: "TS6",
    title: "Reopened row",
    meta: "Affected: list · Marcus Webb, read weight, Reopened pill",
    spec: D.base({
      focus: ["list"],
      list: {
        groups: [
          D.groups.warpSdr([D.rows.dana(), D.rows.marcus({ selected: true })]),
        ],
      },
      thread: D.marcusThread(),
    }),
  }),
  ab({
    file: "TS7",
    page: "pB",
    id: "TS7",
    title: "Awaiting content row",
    meta: "Affected: list · Ken Ito in Other",
    spec: D.base({
      focus: ["list"],
      activeTab: "other",
      list: {
        groups: [
          D.groups.nimbus([D.rows.ken({ selected: true })]),
          D.groups.warpSdr([D.rows.amira()]),
        ],
      },
      thread: D.kenThread(),
    }),
  }),
  ab({
    file: "TS8",
    page: "pB",
    id: "TS8",
    title: "Needs a label row",
    meta: "Affected: list · same row, real snippet, Needs a label",
    spec: D.base({
      focus: ["list"],
      activeTab: "other",
      list: {
        groups: [
          D.groups.nimbus([D.rows.kenLabelled({ selected: true })]),
          D.groups.warpSdr([D.rows.amira()]),
        ],
      },
      thread: D.kenThread({
        label: { value: "Other", desc: "No label yet" },
        messages: [
          D.kenThread().messages[0],
          { raw: D.divider("Sequence stopped on reply · 3 Sep") },
          {
            dir: "in",
            from: "Ken Ito",
            meta: "3 Sep, 17:20",
            body: ["Thanks for the note — what does the team look like today?"],
          },
        ],
        banners: [
          [
            "warn",
            "Could not label this reply: it timed out. You can set the label yourself.",
            "Try again",
          ],
        ],
      }),
    }),
  }),
  ab({
    file: "TS9",
    page: "pB",
    id: "TS9",
    title: "Unmatched row",
    meta: "Affected: list · display name, subject, receiving mailbox",
    spec: D.base({
      focus: ["list"],
      activeTab: "unmatched",
      list: { groups: [D.groups.warpSdr([D.rows.patel({ selected: true })])] },
      thread: D.patelThread(),
    }),
  }),
  ab({
    file: "TS10 interested",
    page: "pB",
    id: "TS10",
    title: "Closed rows · Interested tab",
    meta: "Affected: list · Show closed on · Submitted and Declined",
    spec: D.base({
      focus: ["list"],
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.warpSdr([
            D.rows.dana({ selected: true }),
            D.rows.marcus(),
            D.rows.noah(),
          ]),
          D.groups.warpAe([D.rows.priya()]),
        ],
      },
    }),
  }),
  ab({
    file: "TS10 not interested",
    page: "pB",
    id: "TS10",
    title: "Closed rows · Not interested tab",
    meta: "Affected: list · Stopping at provider… overrides the closed pill",
    spec: D.base({
      focus: ["list"],
      activeTab: "notInterested",
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.nimbus([D.rows.lena({ selected: true })]),
          D.groups.warpSdr([D.rows.tom()]),
        ],
      },
      thread: D.lenaThread(),
    }),
  }),
  ab({
    file: "TS11",
    page: "pB",
    id: "TS11",
    title: "Many rows",
    meta: "Affected: list · twelve rows, sticky group header",
    spec: D.base({
      focus: ["list"],
      counts: { interested: 12, notInterested: 1, other: 2, unmatched: 1 },
      controls: { scope: "All roles" },
      list: {
        groups: [
          D.groups.warpSdr([
            D.rows.dana({ selected: true }),
            D.rows.marcus(),
            {
              name: "Priya Shah",
              time: "6h",
              snippet: "Happy to speak to the founder this week.",
            },
            {
              name: "Noah Brandt",
              unread: true,
              time: "7h",
              snippet: "Keen — what does the ramp look like?",
            },
            {
              name: "Elena Vasquez",
              time: "9h",
              snippet: "Interested, though I’d need to understand the base.",
            },
            {
              name: "Sam Okafor",
              unread: true,
              time: "11h",
              snippet: "Can we talk next week? This week is full.",
            },
            {
              name: "Ruth Adeyemi",
              time: "Yesterday",
              snippet: "Thanks Ruth — sending a couple of times over.",
              you: true,
            },
            {
              name: "Chris Lam",
              time: "Yesterday",
              snippet: "What is the split between outbound and inbound?",
            },
            {
              name: "Nadia Haas",
              time: "2 Sep",
              snippet: "Sounds interesting. Who would I be reporting to?",
            },
            {
              name: "Owen Pryce",
              time: "2 Sep",
              snippet: "Is the team fully remote, or hybrid in New York?",
            },
            {
              name: "Mira Castellanos",
              time: "1 Sep",
              snippet: "Happy to chat — mornings work best for me.",
            },
            {
              name: "Theo Brandão",
              time: "1 Sep",
              snippet: "What does the comp band look like at this level?",
            },
          ]),
        ],
      },
    }),
  }),

  /* ------------------------------------------ C. thread header and label */
  ab({
    file: "TS12",
    page: "pC",
    id: "TS12",
    title: "Header, AI label",
    meta: "Affected: thread header · Set by the assistant",
    spec: D.base({ focus: ["thead"] }),
  }),
  ab({
    file: "TS13",
    page: "pC",
    id: "TS13",
    title: "Header, after relabel",
    meta: "Affected: thread header · row has moved to Not interested",
    spec: D.base({
      focus: ["thead"],
      counts: { interested: 1, notInterested: 2, other: 2, unmatched: 1 },
      list: { groups: [D.groups.warpSdr([D.rows.dana()])] },
      thread: D.marcusThread({
        label: {
          value: "Not interested",
          desc: "Set by Hayk · 4 Sep",
          confirm: "Moved to Not interested.",
          note: true,
        },
      }),
    }),
  }),
  ab({
    file: "TS14",
    page: "pC",
    id: "TS14",
    title: "Header, label disabled",
    meta: "Affected: thread header · reason shown as text under the control",
    spec: D.base({
      focus: ["thead"],
      activeTab: "other",
      list: {
        groups: [
          D.groups.nimbus([D.rows.ken({ selected: true })]),
          D.groups.warpSdr([D.rows.amira()]),
        ],
      },
      thread: D.kenThread(),
    }),
  }),

  /* ------------------------------------------------- D. message history */
  ab({
    file: "TS15",
    h: 1120,
    page: "pD",
    id: "TS15",
    title: "Full thread",
    meta: "Whole screen · 1440 · Light · every message expanded",
    spec: D.base({ thread: D.danaThread({ messages: D.danaMessages() }) }),
  }),
  ab({
    file: "TS15 dark",
    h: 1120,
    page: "pD",
    id: "TS15",
    title: "Full thread · dark",
    meta: "Whole screen · 1440 · Dark",
    theme: "dark",
    spec: D.base({ thread: D.danaThread({ messages: D.danaMessages() }) }),
  }),
  ab({
    ...TAB,
    file: "TS15 768",
    page: "pD",
    id: "TS15",
    title: "Full thread · 768",
    meta: "Stacked panes · thread view with back control",
    spec: D.base({
      vp: "768",
      stackView: "thread",
      thread: D.danaThread({ backBar: backBar("Warp · Sr SDR") }),
    }),
  }),
  ab({
    ...PHONE,
    file: "TS15 390",
    page: "pD",
    id: "TS15",
    title: "Full thread · 390",
    meta: "Stacked panes · thread view with back control",
    spec: D.base({
      vp: "390",
      stackView: "thread",
      thread: D.danaThread({ backBar: backBar("Warp · Sr SDR") }),
    }),
  }),
  ab({
    file: "TS16",
    page: "pD",
    id: "TS16",
    title: "Triage reply and a second candidate message",
    meta: "Affected: message history",
    spec: D.base({
      focus: ["msgs"],
      thread: D.danaThread({
        messages: [
          { ...D.danaMessages()[0], collapsed: true },
          { raw: D.divider("Sequence stopped on reply · 4 Sep") },
          D.danaMessages()[4],
          {
            dir: "out",
            from: "Sarah Chen",
            meta: "sarah@warpcareers.com · 5 Sep · Reply sent by Hayk",
            body: [
              "Glad it caught your interest, Dana. The team is remote across the US, and I can take you through the band on a call. Would Thursday or Friday suit?",
            ],
            sig: ["Sarah Chen", "Head of Talent @ Warp"],
          },
          {
            dir: "in",
            from: "Dana Fox",
            meta: "5 Sep, 16:05",
            body: [
              "Friday afternoon works. Send something over and I’ll take it.",
            ],
          },
        ],
      }),
    }),
  }),
  ab({
    file: "TS17",
    page: "pD",
    id: "TS17",
    title: "Body unavailable",
    meta: "Affected: message history · Ken Ito",
    spec: D.base({
      focus: ["msgs"],
      activeTab: "other",
      list: {
        groups: [
          D.groups.nimbus([D.rows.ken({ selected: true })]),
          D.groups.warpSdr([D.rows.amira()]),
        ],
      },
      thread: D.kenThread(),
    }),
  }),
  ab({
    file: "TS18",
    page: "pD",
    id: "TS18",
    title: "Different address",
    meta: "Affected: message history · Amira Haddad",
    spec: D.base({
      focus: ["msgs"],
      activeTab: "other",
      list: {
        groups: [
          D.groups.warpSdr([D.rows.amira({ selected: true })]),
          D.groups.nimbus([D.rows.ken()]),
        ],
      },
      thread: D.amiraThread(),
    }),
  }),
];
