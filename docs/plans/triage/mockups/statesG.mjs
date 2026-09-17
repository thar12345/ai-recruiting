// Sections G–L: dialogs, composers, the Unmatched workspace and the tag popover.
import * as D from "./data.mjs";
import { ab } from "./statesA.mjs";
import * as P from "./parts.mjs";

const TAB = { w: 768, h: 1060 };
const PHONE = { w: 390, h: 880 };

export const otherList = (sel) => ({
  groups: [
    D.groups.warpSdr([D.rows.amira(sel === "amira" ? { selected: true } : {})]),
    D.groups.nimbus([D.rows.ken()]),
  ],
});

export const unmatchedSpec = (o = {}) =>
  D.base({
    activeTab: "unmatched",
    list: { groups: [D.groups.warpSdr([D.rows.patel({ selected: true })])] },
    thread: P.unmatchedThread(D.linkCard() + P.unmatchedFooter),
    ...o,
  });

export const statesG = [
  ab({
    file: "TS36",
    page: "pG",
    id: "TS36",
    title: "Decline dialog, empty",
    meta: "Dialog over the thread · Decline off until a reason exists",
    spec: D.base({ overlay: P.declineDialog("empty") }),
  }),
  ab({
    file: "TS36 200",
    h: 1400,
    page: "pG",
    id: "TS36",
    title: "Decline dialog · 200% text",
    meta: "1440 wide at 200% text · stacked layout, one column of reasons",
    scale: 2,
    spec: D.base({
      vp: "390",
      narrowLayout: true,
      stackView: "thread",
      overlay: P.declineDialog("empty").replace(
        'class="chips"',
        'class="chips one"',
      ),
    }),
  }),
  ab({
    file: "TS37",
    page: "pG",
    id: "TS37",
    title: "Decline dialog, ready",
    meta: "Two reasons and free text · Decline enabled",
    spec: D.base({ overlay: P.declineDialog("ready") }),
  }),
  ab({
    file: "TS38",
    page: "pH",
    id: "TS38",
    title: "Not interested dialog",
    meta: "Destructive confirm · the suppression sentence is always present",
    spec: D.base({
      activeTab: "notInterested",
      list: { groups: [D.groups.nimbus([D.rows.lena({ selected: true })])] },
      thread: D.lenaThread(),
      overlay: P.notInterestedDialog("ready"),
    }),
  }),
  ab({
    file: "TS38 dark",
    page: "pH",
    id: "TS38",
    title: "Not interested dialog · dark",
    meta: "Destructive confirm · dark theme",
    theme: "dark",
    spec: D.base({
      activeTab: "notInterested",
      list: { groups: [D.groups.nimbus([D.rows.lena({ selected: true })])] },
      thread: D.lenaThread(),
      overlay: P.notInterestedDialog("ready"),
    }),
  }),

  /* -------------------------------------------------- I. Submit composer */
  ab({
    file: "TS39",
    page: "pI",
    id: "TS39",
    title: "Submit, drafting",
    meta: "Dialog on desktop · note read-only while the draft is written",
    spec: D.base({ overlay: P.submitDialog("drafting") }),
  }),
  ab({
    ...TAB,
    file: "TS39 768",
    page: "pI",
    id: "TS39",
    title: "Submit, drafting · 768",
    meta: "Full-screen sheet at 768 and below",
    spec: D.base({
      vp: "768",
      stackView: "thread",
      overlay: P.submitSheet("drafting"),
    }),
  }),
  ab({
    ...PHONE,
    file: "TS39 390",
    page: "pI",
    id: "TS39",
    title: "Submit, drafting · 390",
    meta: "Full-screen sheet",
    spec: D.base({
      vp: "390",
      stackView: "thread",
      overlay: P.submitSheet("drafting"),
    }),
  }),
  ab({
    file: "TS40",
    page: "pI",
    id: "TS40",
    title: "Submit, draft ready",
    meta: "Grounded line and the included items expanded",
    spec: D.base({ overlay: P.submitDialog("expanded") }),
  }),
  ab({
    file: "TS41",
    page: "pI",
    id: "TS41",
    title: "Submit, regenerate panel open",
    meta: "Inline panel inside the dialog, not a second dialog",
    spec: D.base({ overlay: P.submitDialog("regen") }),
  }),
  ab({
    file: "TS42",
    page: "pI",
    id: "TS42",
    title: "Submit, draft failed",
    meta: "Grounding refusal · writing by hand stays open",
    spec: D.base({ overlay: P.submitDialog("failed") }),
  }),

  /* --------------------------------------------------- J. Reply composer */
  ab({
    file: "TS43",
    page: "pJ",
    id: "TS43",
    title: "Reply composer, draft ready",
    meta: "Inline under the history · the action row stays visible",
    spec: D.base({
      thread: D.danaThread({
        messages: D.collapseEarlier(D.danaMessages(), 3),
        composer: P.replyComposer("ready"),
      }),
    }),
  }),
  ab({
    ...TAB,
    file: "TS43 768",
    page: "pJ",
    id: "TS43",
    title: "Reply composer · 768",
    meta: "Stacked panes · composer above the action row",
    spec: D.base({
      vp: "768",
      stackView: "thread",
      thread: D.danaThread({
        messages: D.collapseEarlier(D.danaMessages(), 3),
        composer: P.replyComposer("ready"),
        actions: { buttons: {}, caption: false },
      }),
    }),
  }),
  ab({
    ...PHONE,
    file: "TS43 390",
    page: "pJ",
    id: "TS43",
    title: "Reply composer · 390",
    meta: "Stacked panes · composer above the action row",
    spec: D.base({
      vp: "390",
      stackView: "thread",
      thread: D.danaThread({
        messages: D.danaMessages().slice(4),
        composer: P.replyComposer("ready"),
        actions: { buttons: {}, caption: false },
      }),
    }),
  }),
  ab({
    file: "TS44",
    page: "pJ",
    id: "TS44",
    title: "Reply composer, ambiguous after send",
    meta: "Composer collapsed · Reply off until the next reconcile settles it",
    spec: D.base({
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
    }),
  }),

  /* ----------------------------------------------- K. Unmatched workspace */
  ab({
    file: "TS45",
    page: "pK",
    id: "TS45",
    title: "Unmatched thread with link card",
    meta: "Whole screen · 1440 · no label control, no action row",
    spec: unmatchedSpec(),
  }),
  ab({
    ...TAB,
    file: "TS45 768",
    page: "pK",
    id: "TS45",
    title: "Unmatched · 768",
    meta: "Stacked panes · thread view",
    spec: unmatchedSpec({ vp: "768", stackView: "thread" }),
  }),
  ab({
    ...PHONE,
    file: "TS45 390",
    page: "pK",
    id: "TS45",
    title: "Unmatched · 390",
    meta: "Stacked panes · thread view",
    spec: unmatchedSpec({ vp: "390", stackView: "thread" }),
  }),
  ab({
    file: "TS46",
    page: "pK",
    id: "TS46",
    title: "Link confirm",
    meta: "Small confirm over the Unmatched workspace",
    spec: unmatchedSpec({ overlay: P.linkConfirm }),
  }),
  ab({
    file: "TS47",
    page: "pK",
    id: "TS47",
    title: "Not a candidate dialog",
    meta: "Dismissal with an optional note",
    spec: unmatchedSpec({ overlay: P.notCandidate }),
  }),

  /* ---------------------------------------------------- L. Edge-case tag */
  ab({
    file: "TS48",
    page: "pL",
    id: "TS48",
    title: "Tag popover, Alternate address selected",
    meta: "From the header overflow menu · tags never change the label or the tab",
    spec: D.base({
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
  }),
];
