// Sections E (banners) and F (action row).
import * as D from "./data.mjs";
import * as P from "./parts.mjs";
import { ab } from "./statesA.mjs";

const TAB = { w: 768, h: 1060 };
const PHONE = { w: 390, h: 880 };

const otherList = (sel) => ({
  groups: [
    D.groups.nimbus([D.rows.ken(sel === "ken" ? { selected: true } : {})]),
    D.groups.warpSdr([D.rows.amira(sel === "amira" ? { selected: true } : {})]),
  ],
});

const banner = (id, title, meta, spec) =>
  ab({
    file: id,
    page: "pE",
    id,
    title,
    meta,
    spec: D.base({ focus: ["banners"], ...spec }),
  });

export const statesE = [
  banner(
    "TS19",
    "Assistant label and rationale",
    "Affected: in-thread banners · Dana Fox",
    {},
  ),
  banner("TS20", "Classifying", "Affected: in-thread banners · Amira Haddad", {
    activeTab: "other",
    list: otherList("amira"),
    thread: D.amiraThread({
      label: { value: "Other", desc: "No label yet", disabled: true },
      banners: [["info", "Classifying this reply…"]],
    }),
  }),
  banner(
    "TS21",
    "Waiting for the message content",
    "Affected: in-thread banners · Ken Ito",
    {
      activeTab: "other",
      list: otherList("ken"),
      thread: D.kenThread(),
    },
  ),
  banner(
    "TS22",
    "Could not label this reply",
    "Affected: in-thread banners · one of seven reasons",
    {
      activeTab: "other",
      list: otherList("amira"),
      thread: D.amiraThread({
        label: { value: "Other", desc: "No label yet" },
        banners: [
          [
            "warn",
            "Could not label this reply: it timed out. You can set the label yourself.",
            "Try again",
          ],
        ],
      }),
    },
  ),
  banner("TS23", "Classification not enabled", "Affected: in-thread banners", {
    activeTab: "other",
    list: otherList("amira"),
    thread: D.amiraThread({
      label: { value: "Other", desc: "No label yet" },
      banners: [
        [
          "info",
          "Classification is not enabled in this environment. Set the label yourself.",
        ],
      ],
    }),
  }),
  banner(
    "TS24",
    "Reopened after Decline",
    "Affected: in-thread banners · Marcus Webb",
    {
      list: {
        groups: [
          D.groups.warpSdr([D.rows.dana(), D.rows.marcus({ selected: true })]),
        ],
      },
      thread: D.marcusThread(),
    },
  ),
  banner(
    "TS25",
    "Reopened after Not interested",
    "Affected: in-thread banners and action row",
    {
      activeTab: "notInterested",
      counts: { interested: 1, notInterested: 2, other: 2, unmatched: 1 },
      list: {
        groups: [
          D.groups.warpSdr([D.rows.marcus({ selected: true })]),
          D.groups.nimbus([D.rows.lena()]),
        ],
      },
      focus: ["banners", "actions"],
      thread: D.marcusThread({
        label: { value: "Not interested", desc: "Set by Hayk · 4 Sep" },
        banners: [
          [
            "warn",
            "Closed as Not interested by Hayk on 4 Sep: happy where they are. Marcus is suppressed at Warp, so replies are off. Revoke the suppression on the Company page to write again.",
            "Open Company page",
          ],
        ],
        actions: {
          buttons: { reply: { off: true }, notInterested: { off: true } },
          reasons: [
            { text: "Reply is off: this person is suppressed at Warp." },
            { text: "Already suppressed at Warp." },
          ],
        },
      }),
    },
  ),
  banner(
    "TS26",
    "Submitted, awaiting client delivery",
    "Affected: in-thread banners · Priya Shah",
    {
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.warpSdr([D.rows.dana(), D.rows.marcus()]),
          D.groups.warpAe([D.rows.priya({ selected: true })]),
        ],
      },
      thread: D.priyaThread(),
    },
  ),
  banner(
    "TS27",
    "Stopping at Instantly",
    "Affected: in-thread banners · Tom Reyes",
    {
      activeTab: "notInterested",
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.nimbus([D.rows.lena()]),
          D.groups.warpSdr([D.rows.tom({ selected: true })]),
        ],
      },
      thread: D.tomThread({
        banners: [
          [
            "info",
            "Stopping at Instantly… We will confirm once the provider agrees.",
          ],
        ],
      }),
    },
  ),
  banner(
    "TS28",
    "Stop unconfirmed",
    "Affected: in-thread banners · Tom Reyes",
    {
      activeTab: "notInterested",
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.nimbus([D.rows.lena()]),
          D.groups.warpSdr([D.rows.tom({ selected: true })]),
        ],
      },
      thread: D.tomThread({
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
      }),
    },
  ),
  banner(
    "TS29",
    "Reply send was ambiguous",
    "Affected: in-thread banners and action row · Dana Fox",
    {
      focus: ["banners", "actions"],
      thread: D.danaThread({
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
    },
  ),
  banner(
    "TS30",
    "Edge-case tag set",
    "Affected: in-thread banners · Amira Haddad",
    {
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
    },
  ),

  /* ----------------------------------------------------- F. action row */
  ab({
    file: "TS31",
    page: "pF",
    id: "TS31",
    title: "Action row, all enabled",
    meta: "Whole screen · 1440 · Light",
    spec: D.base(),
  }),
  ab({
    ...TAB,
    file: "TS31 768",
    page: "pF",
    id: "TS31",
    title: "Action row · 768",
    meta: "Stacked panes · thread view · caption hidden below 1280",
    spec: D.base({
      vp: "768",
      stackView: "thread",
      thread: D.danaThread({ actions: { buttons: {}, caption: false } }),
    }),
  }),
  ab({
    ...PHONE,
    file: "TS31 390",
    page: "pF",
    id: "TS31",
    title: "Action row · 390",
    meta: "Stacked panes · four buttons wrap, Not interested keeps its gap",
    spec: D.base({
      vp: "390",
      stackView: "thread",
      thread: D.danaThread({ actions: { buttons: {}, caption: false } }),
    }),
  }),
  ab({
    file: "TS31 200",
    h: 1400,
    page: "pF",
    id: "TS31",
    title: "Action row · 200% text",
    meta: "1440 wide at 200% text · rem breakpoints put it in the stacked layout",
    scale: 2,
    spec: D.base({
      vp: "390",
      narrowLayout: true,
      stackView: "thread",
      thread: D.danaThread({ actions: { buttons: {}, caption: false } }),
    }),
  }),
  ab({
    file: "TS32",
    page: "pF",
    id: "TS32",
    title: "Reply disabled with reason",
    meta: "Affected: action row",
    spec: D.base({
      focus: ["actions"],
      thread: D.danaThread({
        actions: {
          buttons: { reply: { off: true } },
          reasons: [{ text: "Reply is off: this mailbox was retired." }],
        },
      }),
    }),
  }),
  ab({
    file: "TS33",
    page: "pF",
    id: "TS33",
    title: "Action row, conflict",
    meta: "Affected: action row · all four off",
    spec: D.base({
      focus: ["actions"],
      thread: D.danaThread({
        actions: {
          buttons: {
            submit: { off: true },
            decline: { off: true },
            reply: { off: true },
            notInterested: { off: true },
          },
          reasons: [
            {
              text: "This thread changed. Reload to continue.",
              link: "Reload",
            },
          ],
        },
      }),
    }),
  }),
  ab({
    file: "TS34",
    page: "pF",
    id: "TS34",
    title: "Pending, in the dialog that was confirmed",
    meta: "Amended: three of the four presses resolve in a dialog, so the pending label lives there",
    spec: D.base({
      activeTab: "notInterested",
      list: { groups: [D.groups.nimbus([D.rows.lena({ selected: true })])] },
      thread: D.lenaThread(),
      overlay: P.notInterestedDialog("pending"),
    }),
  }),
  ab({
    file: "TS35",
    page: "pF",
    id: "TS35",
    title: "Closed thread footer",
    meta: "Affected: action row · replaced by the outcome line",
    spec: D.base({
      focus: ["actions"],
      controls: { scope: "My roles", closed: true },
      list: {
        groups: [
          D.groups.warpSdr([
            D.rows.dana(),
            D.rows.marcus({
              selected: true,
              pill: ["sec", "Declined"],
              unread: false,
            }),
          ]),
        ],
      },
      thread: D.marcusThread({
        label: { value: "Interested", desc: "Set by the assistant" },
        messages: D.marcusThread().messages.slice(0, 3),
        banners: [],
        actions: {
          closed: {
            pill: ["sec", "Declined"],
            text: "Declined by Hayk · 22 Aug · too senior; strong AE profile but the Role needs an SDR",
            link: "View reasons",
          },
        },
      }),
    }),
  }),
];
