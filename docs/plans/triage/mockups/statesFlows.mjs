// The flows: what a press actually does, step by step, each one a whole screen
// exactly as the app would render it.
import * as D from "./data.mjs";
import { ab } from "./statesA.mjs";
import * as P from "./parts.mjs";
import { otherList, unmatchedSpec } from "./statesG.mjs";

const step = (page, id, title, meta, spec) =>
  ab({ file: `${id}`, page, id, title, meta, spec });

/* ---------------------------------------------------------- Reply flow */

const danaCollapsed = (extra = 3) => D.collapseEarlier(D.danaMessages(), extra);

const sentReply = {
  dir: "out",
  from: "Sarah Chen",
  meta: "sarah@warpcareers.com · 4 Sep · Reply sent by Hayk",
  body: [
    "Glad it caught your interest, Dana. The team is remote across the US — we hire anywhere between ET and PT. I would rather take you through the band on a call than by mail: would Thursday or Friday afternoon suit?",
  ],
  sig: ["Sarah Chen", "Head of Talent @ Warp"],
};

const replyList = (o = {}) => ({
  groups: [
    D.groups.warpSdr([D.rows.dana({ selected: true, ...o }), D.rows.marcus()]),
  ],
});

const replyThread = (composerState, o = {}) =>
  D.danaThread({
    messages: danaCollapsed(),
    composer: composerState ? P.replyComposer(composerState) : undefined,
    ...o,
  });

export const replyFlow = [
  step(
    "fR",
    "R1",
    "Before: the thread as it opens",
    "Step 1 of 8 · Reply has not been pressed",
    D.base(),
  ),
  step(
    "fR",
    "R2",
    "Reply pressed: the composer opens already drafting",
    "Step 2 of 8 · one model call per press · Send is off with its reason",
    D.base({ list: replyList(), thread: replyThread("drafting") }),
  ),
  step(
    "fR",
    "R3",
    "The draft arrives",
    "Step 3 of 8 · editable, marked Assistant draft until the CPL types",
    D.base({ list: replyList(), thread: replyThread("ready") }),
  ),
  step(
    "fR",
    "R4",
    "The CPL edits it",
    "Step 4 of 8 · the Assistant draft pill is gone: these are Hayk’s words now",
    D.base({ list: replyList(), thread: replyThread("edited") }),
  ),
  step(
    "fR",
    "R5",
    "Regenerate asks what was wrong first",
    "Step 5 of 8 · inline panel inside the composer, never a second dialog",
    D.base({ list: replyList(), thread: replyThread("regen") }),
  ),
  step(
    "fR",
    "R6",
    "Regenerating",
    "Step 6 of 8 · the complaint is stored against this exact draft",
    D.base({ list: replyList(), thread: replyThread("regenerating") }),
  ),
  step(
    "fR",
    "R7",
    "Send reply pressed",
    "Step 7 of 8 · suppression is checked again before it goes out",
    D.base({ list: replyList(), thread: replyThread("sending") }),
  ),
  step(
    "fR",
    "R8",
    "Sent: the reply joins the thread",
    "Step 8 of 8 · thread stays open in Interested · the row now reads You:",
    D.base({
      list: {
        groups: [
          D.groups.warpSdr([
            D.rows.dana({
              selected: true,
              unread: false,
              you: true,
              time: "now",
              snippet:
                "Glad it caught your interest, Dana. The team is remote across…",
            }),
            D.rows.marcus(),
          ]),
        ],
      },
      badge: 4,
      thread: D.danaThread({
        messages: [...danaCollapsed(3), sentReply],
      }),
    }),
  ),
  step(
    "fR",
    "R9",
    "Refused at send: the person is suppressed",
    "Failure path · the typed text is kept",
    D.base({ list: replyList(), thread: replyThread("suppressed") }),
  ),
  step(
    "fR",
    "R10",
    "They wrote again while you were typing",
    "Failure path · Send stays enabled, the new message is in the thread",
    D.base({
      list: replyList(),
      thread: D.danaThread({
        messages: [
          ...danaCollapsed(4),
          {
            dir: "in",
            from: "Dana Fox",
            meta: "4 Sep, 11:41",
            body: [
              "Actually — is this the New York team or fully distributed?",
            ],
          },
        ],
        composer: P.replyComposer("newMessage"),
      }),
    }),
  ),
  step(
    "fR",
    "R11",
    "Instantly’s answer was lost",
    "Failure path · the composer closes, nothing is sent twice",
    D.base({
      list: replyList(),
      thread: D.danaThread({
        messages: danaCollapsed(),
        banners: [
          [
            "warn",
            "Your reply may have been sent. We are checking with Instantly and will not send it twice.",
          ],
        ],
        actions: {
          buttons: { reply: { off: true } },
          reasons: [{ text: "Reply is off while we confirm the last one." }],
        },
      }),
    }),
  ),
];

/* --------------------------------------------------------- Submit flow */

const submittedRow = D.rows.dana({
  unread: false,
  time: "now",
  pill: ["ok", "Submitted"],
  snippet:
    "Thanks Sarah, this sounds interesting. What’s the comp band, and is it…",
});

export const submitFlow = [
  step(
    "fS",
    "S1",
    "Submit pressed: the dialog opens drafting",
    "Step 1 of 7 · the note is drafted from the profile and the reply, nothing else",
    D.base({ overlay: P.submitDialog("drafting") }),
  ),
  step(
    "fS",
    "S2",
    "The draft arrives with its grounded line",
    "Step 2 of 7 · every claim traces to profile or reply",
    D.base({ overlay: P.submitDialog("ready") }),
  ),
  step(
    "fS",
    "S3",
    "What goes with it, expanded",
    "Step 3 of 7 · contact details struck through and held back until intro approval",
    D.base({ overlay: P.submitDialog("expanded") }),
  ),
  step(
    "fS",
    "S4",
    "Regenerate asks what was wrong",
    "Step 4 of 7 · an edited note is kept as the CPL’s; only an untouched draft is replaced",
    D.base({ overlay: P.submitDialog("regen") }),
  ),
  step(
    "fS",
    "S5",
    "Write it myself",
    "Alternative · the note empties and unlocks, Submit waits for words",
    D.base({ overlay: P.submitDialog("manual") }),
  ),
  step(
    "fS",
    "S6",
    "The draft failed its grounding check",
    "Failure path · writing by hand stays open",
    D.base({ overlay: P.submitDialog("failed") }),
  ),
  step(
    "fS",
    "S7",
    "Submit pressed",
    "Step 5 of 7 · the dialog closes only when the server answers",
    D.base({ overlay: P.submitDialog("pending") }),
  ),
  step(
    "fS",
    "S8",
    "Refused: the thread changed",
    "Failure path · the dialog stays open and the typed note is kept",
    D.base({ overlay: P.submitDialog("conflict") }),
  ),
  step(
    "fS",
    "S9",
    "Submitted: the thread closes",
    "Step 6 of 7 · awaiting client delivery · the row leaves the open list",
    D.base({
      counts: { interested: 1, notInterested: 1, other: 2, unmatched: 1 },
      badge: 4,
      controls: { scope: "My roles", closed: true },
      list: { groups: [D.groups.warpSdr([submittedRow, D.rows.marcus()])] },
      thread: D.danaThread({
        messages: danaCollapsed(),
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
      }),
    }),
  ),
  step(
    "fS",
    "S10",
    "Submit is off: one is already with the client",
    "Step 7 of 7 · a reopened thread cannot submit twice",
    D.base({
      thread: D.danaThread({
        messages: danaCollapsed(),
        banners: [
          [
            "ok",
            "Submitted by Hayk on 4 Sep · Awaiting client delivery.",
            "View note",
          ],
        ],
        actions: {
          buttons: { submit: { off: true } },
          reasons: [
            { text: "Submit is off: a submission is already with the client." },
          ],
        },
      }),
    }),
  ),
];

/* -------------------------------------------------------- Decline flow */

export const declineFlow = [
  step(
    "fD",
    "D1",
    "Decline pressed: the dialog opens",
    "Step 1 of 4 · Decline is off until a reason exists",
    D.base({ overlay: P.declineDialog("empty") }),
  ),
  step(
    "fD",
    "D2",
    "A reason is given",
    "Step 2 of 4 · chips, the Role Brain’s anti-patterns, and free text",
    D.base({ overlay: P.declineDialog("ready") }),
  ),
  step(
    "fD",
    "D3",
    "Decline pressed",
    "Step 3 of 4 · the dialog closes only when the server answers",
    D.base({ overlay: P.declineDialog("pending") }),
  ),
  step(
    "fD",
    "D4",
    "Refused: the thread changed",
    "Failure path · the typed text is kept",
    D.base({ overlay: P.declineDialog("conflict") }),
  ),
  step(
    "fD",
    "D5",
    "Declined: the thread closes, nobody is suppressed",
    "Step 4 of 4 · Dana stays contactable for other Warp Roles",
    D.base({
      counts: { interested: 1, notInterested: 1, other: 2, unmatched: 1 },
      badge: 4,
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.warpSdr([
            D.rows.dana({
              unread: false,
              time: "now",
              pill: ["sec", "Declined"],
            }),
            D.rows.marcus(),
          ]),
        ],
      },
      thread: D.danaThread({
        messages: danaCollapsed(),
        banners: [],
        actions: {
          closed: {
            pill: ["sec", "Declined"],
            text: "Declined by Hayk · 4 Sep · comp expectations too far apart; location does not work",
            link: "View reasons",
          },
        },
      }),
    }),
  ),
];

/* ------------------------------------------------- Not interested flow */

const lenaList = (row) => ({ groups: [D.groups.nimbus([row])] });

export const notInterestedFlow = [
  step(
    "fN",
    "N1",
    "Not interested pressed: the dialog opens",
    "Step 1 of 5 · a different dialog from Decline, because this suppresses",
    D.base({
      activeTab: "notInterested",
      list: lenaList(D.rows.lena({ selected: true })),
      thread: D.lenaThread(),
      overlay: P.notInterestedDialog("empty"),
    }),
  ),
  step(
    "fN",
    "N2",
    "What they said, in their words",
    "Step 2 of 5 · stored as candidate-sourced feedback, never as CPL judgment",
    D.base({
      activeTab: "notInterested",
      list: lenaList(D.rows.lena({ selected: true })),
      thread: D.lenaThread(),
      overlay: P.notInterestedDialog("ready"),
    }),
  ),
  step(
    "fN",
    "N3",
    "Close and suppress pressed",
    "Step 3 of 5 · suppression is Company-wide and cannot be undone here",
    D.base({
      activeTab: "notInterested",
      list: lenaList(D.rows.lena({ selected: true })),
      thread: D.lenaThread(),
      overlay: P.notInterestedDialog("pending"),
    }),
  ),
  step(
    "fN",
    "N4",
    "Closed: stopping at the provider",
    "Step 4 of 5 · the row keeps Stopping at provider… until Instantly agrees",
    D.base({
      activeTab: "notInterested",
      counts: { interested: 2, notInterested: null, other: 2, unmatched: 1 },
      badge: 4,
      controls: { scope: "My roles", closed: true },
      list: lenaList(
        D.rows.lena({
          selected: true,
          unread: false,
          time: "now",
          pill: ["info", "Stopping at provider…"],
        }),
      ),
      thread: D.lenaThread({
        banners: [
          [
            "info",
            "Stopping at Instantly… We will confirm once the provider agrees.",
          ],
        ],
        actions: {
          closed: {
            pill: ["bad", "Not interested"],
            text: "Not interested by Hayk · 4 Sep · happy where they are",
          },
        },
      }),
    }),
  ),
  step(
    "fN",
    "N5",
    "Instantly confirmed the stop",
    "Step 5 of 5 · the banner goes, the closed outcome stays",
    D.base({
      activeTab: "notInterested",
      counts: { interested: 2, notInterested: null, other: 2, unmatched: 1 },
      badge: 4,
      controls: { scope: "My roles", closed: true },
      list: lenaList(
        D.rows.lena({
          selected: true,
          unread: false,
          time: "now",
          pill: ["bad", "Not interested"],
        }),
      ),
      thread: D.lenaThread({
        banners: [],
        actions: {
          closed: {
            pill: ["bad", "Not interested"],
            text: "Not interested by Hayk · 4 Sep · happy where they are",
          },
        },
      }),
    }),
  ),
  step(
    "fN",
    "N6",
    "Two checks later, still unconfirmed",
    "Failure path · an operator is notified; the thread stays closed",
    D.base({
      activeTab: "notInterested",
      counts: { interested: 2, notInterested: null, other: 2, unmatched: 1 },
      badge: 4,
      controls: { scope: "My roles", closed: true },
      list: lenaList(
        D.rows.lena({
          selected: true,
          unread: false,
          time: "2d",
          pill: ["info", "Stopping at provider…"],
        }),
      ),
      thread: D.lenaThread({
        banners: [
          [
            "info",
            "Stopping at Instantly… We will confirm once the provider agrees.",
          ],
          [
            "warn",
            "Instantly has not confirmed the stop after two checks. An operator has been notified.",
          ],
        ],
        actions: {
          closed: {
            pill: ["bad", "Not interested"],
            text: "Not interested by Hayk · 2 Sep · happy where they are",
          },
        },
      }),
    }),
  ),
];

/* ------------------------------------------------- Relabel and tag flow */

export const labelFlow = [
  step(
    "fL",
    "L1",
    "The label control, open",
    "Step 1 of 4 · three options; Unmatched is never one of them",
    D.base({
      list: {
        groups: [
          D.groups.warpSdr([D.rows.dana(), D.rows.marcus({ selected: true })]),
        ],
      },
      thread: D.marcusThread({
        label: {
          value: "Interested",
          desc: "Set by the assistant",
          menuOpen: true,
        },
      }),
    }),
  ),
  step(
    "fL",
    "L2",
    "Relabelled: it applies at once",
    "Step 2 of 4 · the row moves tab, the thread stays open, a note is optional",
    D.base({
      counts: { interested: 1, notInterested: 2, other: 2, unmatched: 1 },
      list: { groups: [D.groups.warpSdr([D.rows.dana({ selected: false })])] },
      thread: D.marcusThread({
        label: {
          value: "Not interested",
          desc: "Set by Hayk · 4 Sep",
          confirm: "Moved to Not interested.",
          note: true,
        },
      }),
    }),
  ),
  step(
    "fL",
    "L3",
    "The overflow menu",
    "Step 3 of 4 · Add a tag, Classify again, Open candidate",
    D.base({
      activeTab: "other",
      list: otherList("amira"),
      thread: D.amiraThread({
        label: {
          value: "Other",
          desc: "Set by the assistant",
          overflowOpen: true,
        },
      }),
    }),
  ),
  step(
    "fL",
    "L4",
    "Add a tag",
    "Step 4 of 4 · the address is prefilled when the reply came from another one",
    D.base({
      activeTab: "other",
      list: otherList("amira"),
      thread: D.amiraThread({
        label: {
          value: "Other",
          desc: "Set by the assistant",
          tagOpen: "amira.haddad.home@gmail.com",
        },
      }),
    }),
  ),
  step(
    "fL",
    "L5",
    "The tag is saved",
    "After · a log entry and a banner; the label, the tab and sending are untouched",
    D.base({
      activeTab: "other",
      list: otherList("amira"),
      thread: D.amiraThread({
        banners: [
          [
            "info",
            "Tagged: alternate address · Reply to amira.haddad.home@gmail.com by hand if you want to continue there.",
            "Change tag",
          ],
        ],
      }),
    }),
  ),
  step(
    "fL",
    "L6",
    "Classify again",
    "After · the assistant runs again; a human label would never be overwritten",
    D.base({
      activeTab: "other",
      list: otherList("amira"),
      thread: D.amiraThread({
        label: { value: "Other", desc: "Set by the assistant", disabled: true },
        banners: [["info", "Classifying this reply…"]],
      }),
    }),
  ),
];

/* ----------------------------------------------------- Unmatched flow */

export const unmatchedFlow = [
  step(
    "fU",
    "U1",
    "An unmatched reply",
    "Step 1 of 4 · no label control and no action row: we do not know who wrote",
    unmatchedSpec(),
  ),
  step(
    "fU",
    "U2",
    "Link pressed: confirm who this is",
    "Step 2 of 4 · says what linking does before it writes",
    unmatchedSpec({ overlay: P.linkConfirm }),
  ),
  step(
    "fU",
    "U3",
    "Linking",
    "Step 3 of 4 · one unit: owner, evidence, sequence stopped, classification requested",
    unmatchedSpec({
      thread: P.unmatchedThread(P.linkCardPending + P.unmatchedFooter),
    }),
  ),
  step(
    "fU",
    "U4",
    "Linked: it leaves Unmatched",
    "Step 4 of 4 · the app has no toasts, so the pane says so and offers the thread",
    D.base({
      activeTab: "unmatched",
      counts: { interested: 2, notInterested: 1, other: 3, unmatched: null },
      badge: 5,
      list: {
        mode: "empty",
        title: "Nothing to match.",
        sub: "Email replies Instantly could not tie to a candidate land here.",
      },
      thread: {
        ...D.patelThread(),
        banners: [],
        extra: P.linkedConfirmation,
        actions: null,
      },
    }),
  ),
  step(
    "fU",
    "U5",
    "Not a candidate",
    "Alternative · dismissed with a note, findable under Show closed",
    unmatchedSpec({ overlay: P.notCandidate }),
  ),
  step(
    "fU",
    "U6",
    "Dismissed",
    "After · closed, not deleted",
    D.base({
      activeTab: "unmatched",
      counts: { interested: 2, notInterested: 1, other: 2, unmatched: null },
      badge: 4,
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.warpSdr([
            D.rows.patel({
              selected: true,
              unread: false,
              pill: ["sec", "Dismissed"],
            }),
          ]),
        ],
      },
      thread: {
        ...D.patelThread(),
        banners: [],
        actions: {
          closed: {
            pill: ["sec", "Dismissed"],
            text: "Dismissed by Hayk · 6 Sep · agency mail, not a candidate",
          },
        },
      },
    }),
  ),
];

/* -------------------------------------------------------- List controls */

const allRolesList = {
  groups: [
    D.groups.warpSdr([D.rows.dana({ selected: true }), D.rows.marcus()]),
    {
      title: "Northwind · Support Lead",
      rows: [
        {
          name: "Sasha Rendel",
          unread: true,
          time: "3h",
          snippet: "Interested — is this the AI support team?",
        },
        {
          name: "Iris Boone",
          time: "Yesterday",
          snippet: "Happy to talk next week if that works.",
        },
      ],
    },
  ],
};

export const controlFlow = [
  step(
    "fC",
    "C1",
    "The scope switch, open",
    "Step 1 of 6 · My roles means the Roles whose assigned CPL is the signed-in Member",
    D.base({ controls: { scope: "My roles", openMenu: "scope" } }),
  ),
  step(
    "fC",
    "C2",
    "All roles",
    "Step 2 of 6 · the choice persists for the Member; the badge still counts My roles",
    D.base({
      counts: { interested: 4, notInterested: 2, other: 3, unmatched: 1 },
      controls: { scope: "All roles" },
      list: allRolesList,
    }),
  ),
  step(
    "fC",
    "C3",
    "The Company or Role filter, open",
    "Step 3 of 6 · Companies expand to their Roles, inside the current scope",
    D.base({ controls: { scope: "My roles", openMenu: "company" } }),
  ),
  step(
    "fC",
    "C4",
    "Filtered to one Company",
    "Step 4 of 6 · the chip clears it; counts follow the filter",
    D.base({
      counts: { interested: 2, notInterested: null, other: 1, unmatched: 1 },
      controls: { scope: "My roles", companyChip: "Warp" },
    }),
  ),
  step(
    "fC",
    "C5",
    "Searching",
    "Step 5 of 6 · name or any address seen on the thread; the tab does not change",
    D.base({
      counts: {
        interested: 1,
        notInterested: null,
        other: null,
        unmatched: null,
      },
      controls: { scope: "My roles", search: "dana" },
      list: { groups: [D.groups.warpSdr([D.rows.dana({ selected: true })])] },
    }),
  ),
  step(
    "fC",
    "C6",
    "Show closed",
    "Step 6 of 6 · closed threads appear in their own tab and are never counted",
    D.base({
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.warpSdr([D.rows.dana({ selected: true }), D.rows.marcus()]),
          D.groups.warpAe([D.rows.priya()]),
        ],
      },
    }),
  ),
];

export const statesFlows = [
  ...controlFlow,
  ...labelFlow,
  ...replyFlow,
  ...submitFlow,
  ...declineFlow,
  ...notInterestedFlow,
  ...unmatchedFlow,
];
