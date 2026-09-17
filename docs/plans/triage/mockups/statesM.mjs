// Sections M (empty, loading, unavailable) and N (elsewhere in the app).
import { icon, pill } from "./ui.mjs";
import * as D from "./data.mjs";
import { ab } from "./statesA.mjs";

const NO_COUNTS = {
  interested: null,
  notInterested: null,
  other: null,
  unmatched: null,
};

export const statesM = [
  ab({
    file: "TS49",
    page: "pM",
    id: "TS49",
    title: "Tab empty",
    meta: "Interested empty · other tabs still carry counts",
    spec: D.base({
      counts: { interested: null, notInterested: 1, other: 2, unmatched: 1 },
      badge: 3,
      list: {
        mode: "empty",
        title: "Nothing in Interested.",
        sub: "Replies the assistant labels Interested land here.",
      },
      thread: { mode: "select" },
    }),
  }),
  ab({
    file: "TS50",
    page: "pM",
    id: "TS50",
    title: "Whole inbox empty",
    meta: "No counts anywhere · sidebar badge absent",
    spec: D.base({
      counts: NO_COUNTS,
      badge: null,
      list: {
        mode: "empty",
        title: "No replies yet.",
        sub: "When a candidate replies to a sequence, the thread appears here.",
      },
      thread: { mode: "select" },
    }),
  }),
  ab({
    file: "TS51",
    page: "pM",
    id: "TS51",
    title: "Loading",
    meta: "Both panes busy · tabs without counts",
    spec: D.base({
      counts: NO_COUNTS,
      badge: null,
      list: { mode: "loading" },
      thread: { mode: "loading" },
    }),
  }),
  ab({
    file: "TS52",
    page: "pM",
    id: "TS52",
    title: "List unavailable",
    meta: "List failed · a thread opened by link still loads",
    spec: D.base({
      counts: NO_COUNTS,
      badge: null,
      list: {
        mode: "alert",
        text: "The reply list could not be loaded.",
        action: "Try again",
      },
    }),
  }),
  ab({
    file: "TS53",
    page: "pM",
    id: "TS53",
    title: "Thread unavailable",
    meta: "Thread failed · the list is unaffected",
    spec: D.base({
      thread: {
        mode: "alert",
        text: "This thread could not be loaded.",
        action: "Try again",
      },
    }),
  }),
  ab({
    file: "TS54",
    page: "pM",
    id: "TS54",
    title: "Thread not found",
    meta: "Deep link to a thread that is not available",
    spec: D.base({
      list: { groups: [D.groups.warpSdr([D.rows.dana(), D.rows.marcus()])] },
      thread: {
        mode: "notfound",
        title: "That thread is not available.",
        action: "Back to Triage",
      },
    }),
  }),
  ab({
    file: "TS55",
    page: "pM",
    id: "TS55",
    title: "Counts unavailable",
    meta: "Tab names without numbers · badge absent, never a zero",
    spec: D.base({ counts: NO_COUNTS, badge: null }),
  }),
  ab({
    file: "TS56",
    page: "pM",
    id: "TS56",
    title: "Unknown state",
    meta: "Neutral pill and the raw code · never a guess",
    spec: D.base({
      focus: ["thead", "actions"],
      list: {
        groups: [
          D.groups.warpSdr([
            D.rows.dana(),
            D.rows.marcus({
              selected: true,
              pill: ["sec", "Status unavailable"],
            }),
          ]),
        ],
      },
      thread: D.marcusThread({
        pills: [
          ["sec", "Email"],
          ["sec", "Status unavailable"],
        ],
        label: {
          value: "Interested",
          desc: "Set by the assistant",
          disabled: true,
        },
        banners: [],
        messages: D.marcusThread().messages.slice(0, 3),
        extra: `<div class="banners"><div class="mono">thread_state: awaiting_merge_review</div></div>`,
        actions: {
          buttons: {
            submit: { off: true },
            decline: { off: true },
            reply: { off: true },
            notInterested: { off: true },
          },
          reasons: [
            { text: "Decisions are off until this thread’s state is known." },
          ],
        },
      }),
    }),
  }),
];

/* --------------------------------------------------- N. elsewhere in the app */

const sidebarCrop = `<div style="width:11.75rem;background:var(--sidebar);border-radius:.5rem;padding:.5rem;display:flex;flex-direction:column">
  <div class="sb-item">${icon.briefcase}<span>Roles</span></div>
  <div class="sb-item on">${icon.inbox}<span>Triage</span><span class="sb-badge" aria-label="Triage, 4 unread">4</span></div>
  <div class="sb-item">${icon.building}<span>Companies</span></div>
  <div class="sb-item">${icon.settings}<span>Settings</span></div>
</div>`;

const card = (title, desc, body) => `<div class="card">
  <div><h3>${title}</h3>${desc ? `<div class="desc">${desc}</div>` : ""}</div>
  ${body}
</div>`;

const nBody = `<div class="app" style="position:relative">
  <div class="main">
    <header class="pagehead"><div><h1>Elsewhere in the app</h1><p>Section N. The four surfaces that reach into Triage. No TS ids: the brief numbers none of these.</p></div></header>
    <div style="flex:1;min-height:0;padding:1.5rem;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.25rem;align-content:start">
      ${card(
        "Sidebar badge",
        "Unread open threads plus unmatched replies, over the Member’s scope. Absent at zero, and absent — not zero — when it cannot be read.",
        sidebarCrop,
      )}
      ${card(
        "Outreach tab · Members card",
        "Header line under the Publish summary, only above zero.",
        `<div style="display:flex;flex-direction:column;gap:.75rem">
          <div style="display:flex;align-items:center;gap:.5rem"><span class="linkbtn linkpri">2 unmatched replies → Triage</span></div>
          <div style="border:1px solid var(--border);border-radius:.5rem;padding:.5rem .625rem;display:flex;align-items:center;gap:.75rem">
            <span class="avatar">DF</span>
            <span style="flex:1;font-size:var(--t-control);font-weight:600">Dana Fox</span>
            ${pill("info", "Replied")}
            <span class="linkbtn linkpri">in Triage</span>
          </div>
        </div>`,
      )}
      ${card(
        "Settings · Instantly card",
        "The existing unmatched line becomes a link, opening the Unmatched tab with All roles.",
        `<div style="display:flex;flex-direction:column;gap:.5rem">
          <div style="display:flex;align-items:center;gap:.5rem;font-size:var(--t-body)">${pill("ok", "Connected")}<span class="fielddesc">Checked 4 Sep, 12:40</span></div>
          <div style="font-size:var(--t-body)"><span class="linkbtn linkpri">1 unmatched reply</span></div>
        </div>`,
      )}
      ${card(
        "Role overview · Submissions card",
        "Submissions awaiting delivery, with a link back to the thread.",
        `<div style="border:1px solid var(--border);border-radius:.5rem;padding:.5rem .625rem;display:flex;align-items:center;gap:.75rem">
          <span class="avatar">PS</span>
          <span style="flex:1;display:flex;flex-direction:column">
            <b style="font-size:var(--t-control)">Priya Shah</b>
            <span class="fielddesc">Submitted by Hayk · 4 Sep</span>
          </span>
          ${pill("ok", "Awaiting client delivery")}
          <span class="linkbtn linkpri">Open thread</span>
        </div>`,
      )}
    </div>
  </div>
</div>`;

const memberRow = (initials, name, badge, detail, link) => `
  <div style="display:flex;align-items:flex-start;gap:.75rem;border:1px solid var(--border);border-radius:.5rem;padding:.625rem .75rem">
    <span class="avatar">${initials}</span>
    <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:.125rem">
      <b style="font-size:var(--t-control)">${name}</b>
      <span class="fielddesc">${detail}</span>
    </span>
    <span style="display:flex;flex-direction:column;align-items:flex-end;gap:.25rem">
      ${pill(badge[0], badge[1])}
      ${link ? `<span class="linkbtn linkpri">${link}</span>` : ""}
    </span>
  </div>`;

const decisionsBody = `<div class="app" style="position:relative">
  <div class="main">
    <header class="pagehead"><div><h1>What each decision writes on the Members card</h1><p>Section N. The Outreach tab is Sending's screen; these are the only ways a Triage decision changes a row on it.</p></div></header>
    <div style="flex:1;min-height:0;padding:1.5rem;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.25rem;align-content:start">
      ${card(
        "A reply arrives",
        "Triage accepts it, moves the candidate to the Replied stage once, and the row links to the thread.",
        memberRow(
          "DF",
          "Dana Fox",
          ["info", "Replied"],
          "Reply recorded 4 Sep UTC.",
          "in Triage",
        ),
      )}
      ${card(
        "After Submit",
        "The status stays Replied — the stage moves only when the future Slack slice posts the card — and the detail line says what happened. Sending owns this line and reads it from the Triage thread.",
        memberRow(
          "DF",
          "Dana Fox",
          ["info", "Replied"],
          "Submitted 4 Sep · awaiting client delivery.",
          "in Triage",
        ),
      )}
      ${card(
        "After Decline",
        "Same shape. Declined is a thread outcome, not a pipeline state, and the person stays contactable for another Warp Role.",
        memberRow(
          "DF",
          "Dana Fox",
          ["info", "Replied"],
          "Declined 4 Sep · too senior.",
          "in Triage",
        ),
      )}
      ${card(
        "After Not interested",
        "The one decision that moves the row. The existing Company suppression command blocks the membership, stops every active enrollment at that Company and holds it.",
        memberRow(
          "LO",
          "Lena Ortiz",
          ["bad", "Blocked"],
          "Suppression hold. The sequence is stopped.",
          "in Triage",
        ),
      )}
    </div>
  </div>
</div>`;

export const statesN = [
  ab({
    file: "N elsewhere",
    page: "pN",
    id: "N",
    title: "Elsewhere in the app",
    meta: "Sidebar badge · Outreach Members card · Settings · Role overview",
    custom: nBody,
  }),
  ab({
    file: "N decisions",
    page: "pN",
    id: "N",
    title: "Members rows after each decision",
    meta: "Agreed: the outcome rides the detail line · only Not interested changes the status itself",
    custom: decisionsBody,
  }),
];
