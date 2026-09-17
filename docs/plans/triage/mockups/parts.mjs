// The dialogs, composers and panels, each parameterised by the state it is in,
// so the flow pages can draw every step of pressing a button.
import { icon, pill } from "./ui.mjs";
import * as D from "./data.mjs";

export const cb = (on, label) =>
  `<label class="chip"><span class="cbox${on ? " on" : ""}">${on ? icon.check : ""}</span><span>${label}</span></label>`;
export const ta = (attrs, inner) => `<div class="ta" ${attrs}>${inner}</div>`;
export const ph = (text) =>
  `<span style="color:var(--muted-foreground)">${text}</span>`;
export const pendingBtn = (cls, label) =>
  `<span class="btn ${cls} off">${icon.spinner}${label}</span>`;
export const regenerateBtn = (label = "Regenerate") =>
  `<span class="btn out sm">${icon.sparkles}${label}</span>`;
export const writeItMyselfBtn = `<span class="btn out sm">Write it myself</span>`;
export const draftFailedAlert = (text) =>
  `<div class="alert warn" role="alert">${icon.warning}<div>${text}<div class="act"><span class="btn out sm">${icon.sparkles}Try again</span>${writeItMyselfBtn}</div></div></div>`;
export const inlineError = (text) =>
  `<div class="alert bad" role="alert">${icon.warning}<div>${text}</div></div>`;

/* ----------------------------------------------------------- G. Decline */

export const declineDialog = (state = "empty") => {
  const filled = state !== "empty";
  return `<div class="ovl"><div class="dlg md">
  <div>
    <div class="dlgtitle">Decline Dana Fox for Sr SDR</div>
    <div class="dlgdesc">A good reply, but not for this Role. Dana stays contactable for other Roles at Warp. Say why so the next person sees it.</div>
  </div>
  ${state === "conflict" ? inlineError("This thread changed since you opened it. Reload to continue.") : ""}
  <div>
    <div class="legend">Reason</div>
    <div class="chips">
      ${cb(filled, "Too senior")}${cb(false, "Too junior")}
      ${cb(false, "Wrong domain or industry")}${cb(filled, "Location does not work")}
      ${cb(false, "Comp expectations too far apart")}${cb(false, "Not a fit for this Role")}
    </div>
    <div class="sublab">From the Role Brain</div>
    <div class="chips">
      ${cb(false, "Already been an AE")}${cb(false, "Agency background only")}
      ${cb(false, "Less than one year in seat")}
    </div>
  </div>
  <div>
    <span class="fieldlab">Anything else</span>
    ${ta(
      'style="min-height:4.5rem"',
      filled
        ? "Wants fully remote and a band we cannot reach on this Role. Worth keeping warm for the Founding AE search."
        : ph("Optional if you picked a reason above"),
    )}
    <div class="count">${filled ? "118" : "0"} / 2000</div>
  </div>
  <div class="dlgfoot">
    ${filled ? "" : '<span class="why">Pick a reason or write one.</span>'}
    <span class="btn out${state === "pending" ? " off" : ""}">Cancel</span>
    ${state === "pending" ? pendingBtn("pri", "Declining…") : `<span class="btn pri${filled ? "" : " off"}">Decline</span>`}
  </div>
</div></div>`;
};

/* -------------------------------------------------- H. Not interested */

export const notInterestedDialog = (
  state = "ready",
) => `<div class="ovl"><div class="dlg md">
  <div>
    <div class="dlgtitle">Close as not interested</div>
    <div class="dlgdesc" style="color:var(--warning)">Lena said no. This closes the thread and suppresses Lena across every Nimbus Health Role. Record what they said, in their words.</div>
  </div>
  <div>
    <div class="legend">What they said</div>
    <div class="chips">
      ${cb(false, "Comp too low")}${cb(state !== "empty", "Happy where they are")}
      ${cb(false, "Not looking")}${cb(false, "Wrong location")}
      ${cb(false, "Wrong seniority")}${cb(false, "Bad timing")}
    </div>
  </div>
  <div>
    <span class="fieldlab">In their words</span>
    ${ta('style="min-height:4rem"', state === "empty" ? ph("Quote or paraphrase what they said") : "“Happy where I am, thanks.”")}
    <div class="count">${state === "empty" ? "0" : "26"} / 2000</div>
  </div>
  <div class="fielddesc">Sending to Lena stops now at Nimbus Health. Instantly will confirm the stop shortly.</div>
  <div class="dlgfoot">
    ${state === "empty" ? '<span class="why">Pick a reason or write one.</span>' : ""}
    <span class="btn out${state === "pending" ? " off" : ""}">Cancel</span>
    ${
      state === "pending"
        ? pendingBtn("bad", "Closing and suppressing…")
        : `<span class="btn bad${state === "empty" ? " off" : ""}">Close and suppress</span>`
    }
  </div>
</div></div>`;

/* ------------------------------------------------------- I. Submit note */

const NOTE_TEXT =
  "Dana has run outbound as an SDR II at Plaid for two years and replied the same day, asking about the comp band and whether the team is remote. They want to talk this week.";

const regenPanel = `<div class="panel">
  <div>
    <div class="legend">What was wrong</div>
    <div class="chips">
      ${cb(true, "Inaccurate")}${cb(false, "Too generic")}
      ${cb(false, "Wrong emphasis")}${cb(false, "Misses what they said")}
      ${cb(false, "Too long")}
    </div>
  </div>
  <div><span class="fieldlab">Anything else</span>${ta('style="min-height:2.75rem"', ph("Say more if a chip does not cover it"))}</div>
  <div><span class="fieldlab">What you want instead (optional)</span>${ta('style="min-height:2.75rem"', ph("Lead on the same-day reply"))}</div>
  <div class="frow"><span class="fright"><span class="btn out sm">Cancel</span><span class="btn pri sm">Regenerate</span></span></div>
</div>`;

const includedCollapsed = `<div class="discl">
  <div class="hd">${icon.chevronRight}<span>Included with this submission</span></div>
</div>`;

const includedExpanded = `<div class="discl">
  <div class="hd">${icon.chevronDown}<span>Included with this submission</span></div>
  <div style="display:flex;flex-direction:column;gap:.5rem">
    <div class="fielddesc" style="color:var(--foreground);font-weight:600">Email thread · 4 messages</div>
    <div style="border:1px solid var(--border);border-radius:.5rem;padding:.5rem .625rem;display:flex;flex-direction:column;gap:.5rem;font-size:var(--t-caption);color:var(--muted-foreground)">
      <div><b style="color:var(--foreground)">Sarah Chen</b> · 2 Sep · Step 1 of 3 — Hi Dana, I’m building out the founding sales team at Warp…</div>
      <div><b style="color:var(--foreground)">Sarah Chen</b> · 3 Sep · Step 2 of 3 — Floating this back up, Dana…</div>
      <div><b style="color:var(--foreground)">Sarah Chen</b> · 4 Sep · Step 3 of 3 — Last note from me, Dana…</div>
      <div><b style="color:var(--foreground)">Dana Fox</b> · <span class="struck">dana.fox@fastmail.com</span> ${pill("sec", "held back until intro approval")} · 4 Sep, 11:02 — Thanks Sarah, this sounds interesting. What’s the comp band, and is it remote?</div>
    </div>
    <div class="fielddesc">LinkedIn · linkedin.com/in/danafox</div>
  </div>
</div>`;

const submitBody = (mode) => {
  const note =
    mode === "drafting"
      ? ta(
          'style="min-height:6rem"',
          `<div class="shimmer" style="width:92%"></div><div class="shimmer" style="width:78%"></div><div class="shimmer" style="width:54%"></div>${ph("Drafting from Dana’s profile and reply…")}`,
        )
      : mode === "manual"
        ? ta(
            'style="min-height:6rem"',
            ph("Two or three sentences for the hiring manager"),
          )
        : ta('style="min-height:6rem"', NOTE_TEXT);
  const under =
    mode === "drafting"
      ? `<div class="frow"><span class="fright">${writeItMyselfBtn}</span></div>`
      : mode === "failed"
        ? draftFailedAlert(
            "Could not draft the note: the draft made a claim the profile and reply do not support. Write it yourself or try again.",
          )
        : mode === "manual"
          ? `<div class="frow"><span class="fielddesc">Written by Hayk. Nothing is drafted for this submission.</span></div>`
          : `<div class="frow"><span style="display:flex;align-items:center;gap:.375rem;font-size:var(--t-body);color:var(--success)">Grounded in:${pill("ok", "profile")}${pill("ok", "reply")}</span><span class="fright">${regenerateBtn()}${writeItMyselfBtn}</span></div>`;
  return `${mode === "conflict" ? inlineError("This thread changed since you opened it. Reload to continue.") : ""}
  <div>
    <span class="fieldlab">Submit note</span>
    ${note}
    ${under}
  </div>
  ${mode === "regen" ? regenPanel : ""}
  ${mode === "expanded" ? includedExpanded : includedCollapsed}`;
};

const submitFooterNote = (mode) =>
  `Recorded now. Delivered to the client’s Slack when that connection is set up.${
    mode === "drafting"
      ? " Submit turns on when the note is ready."
      : mode === "manual"
        ? " Submit turns on once the note has something in it."
        : ""
  }`;

export const submitDialog = (
  mode = "ready",
) => `<div class="ovl"><div class="dlg lg">
  <div>
    <div class="dlgtitle">Submit Dana Fox to Warp</div>
    <div class="dlgdesc">Two or three sentences the hiring manager will read. The full email thread and Dana’s LinkedIn go with it. Contact details are held back until they approve the intro.</div>
  </div>
  ${submitBody(mode)}
  <div class="dlgfoot">
    <span class="why">${submitFooterNote(mode)}</span>
    <span class="btn out${mode === "pending" ? " off" : ""}">Cancel</span>
    ${
      mode === "pending"
        ? pendingBtn("pri", "Submitting…")
        : `<span class="btn pri${mode === "drafting" || mode === "manual" ? " off" : ""}">Submit</span>`
    }
  </div>
</div></div>`;

export const submitSheet = (mode = "drafting") => `<div class="sheetfull">
  <div style="flex:none;display:flex;align-items:flex-start;gap:.75rem;padding:1rem;border-bottom:1px solid var(--border)">
    <div style="flex:1">
      <div class="dlgtitle">Submit Dana Fox to Warp</div>
      <div class="dlgdesc">Two or three sentences the hiring manager will read. The full email thread and Dana’s LinkedIn go with it. Contact details are held back until they approve the intro.</div>
    </div>
    <span class="icobtn">${icon.x}</span>
  </div>
  <div class="body">${submitBody(mode)}</div>
  <div style="flex:none;border-top:1px solid var(--border);background:color-mix(in oklch,var(--muted) 50%,transparent);padding:1rem;display:flex;flex-direction:column;gap:.5rem">
    <div class="fielddesc">${submitFooterNote(mode)}</div>
    <div class="frow"><span class="btn out" style="flex:1;justify-content:center">Cancel</span>${
      mode === "pending"
        ? `<span class="btn pri off" style="flex:1;justify-content:center">${icon.spinner}Submitting…</span>`
        : `<span class="btn pri${mode === "drafting" ? " off" : ""}" style="flex:1;justify-content:center">Submit</span>`
    }</div>
  </div>
</div>`;

/* ------------------------------------------------------- J. Reply composer */

const REPLY_TEXT =
  "Glad it caught your interest, Dana. The team is remote across the US, and I can take you through the band on a call rather than by mail. Would Thursday or Friday afternoon suit?";
const EDITED_TEXT =
  "Glad it caught your interest, Dana. The team is remote across the US — we hire anywhere between ET and PT. I would rather take you through the band on a call than by mail: would Thursday or Friday afternoon suit?";

const replyRegenPanel = `<div class="panel">
  <div>
    <div class="legend">What was wrong</div>
    <div class="chips">
      ${cb(false, "Inaccurate")}${cb(true, "Wrong tone")}
      ${cb(false, "Too long")}${cb(false, "Does not answer their question")}
      ${cb(false, "Wrong emphasis")}
    </div>
  </div>
  <div><span class="fieldlab">Anything else</span>${ta('style="min-height:2.75rem"', ph("Say more if a chip does not cover it"))}</div>
  <div><span class="fieldlab">What you want instead (optional)</span>${ta('style="min-height:2.75rem"', ph("Warmer, and offer two times"))}</div>
  <div class="frow"><span class="fright"><span class="btn out sm">Cancel</span><span class="btn pri sm">Regenerate</span></span></div>
</div>`;

export const replyComposer = (state = "ready") => {
  const drafting = state === "drafting" || state === "regenerating";
  const text =
    state === "edited" || state === "sending" ? EDITED_TEXT : REPLY_TEXT;
  const area = drafting
    ? ta(
        'style="min-height:5.5rem"',
        `<div class="shimmer" style="width:88%"></div><div class="shimmer" style="width:72%"></div>${ph(state === "regenerating" ? "Drafting a new reply…" : "Drafting a reply…")}`,
      )
    : ta('style="min-height:5.5rem"', text);
  const draftPill =
    state === "ready" || state === "regen"
      ? pill("info", "Assistant draft")
      : "";
  return `<div class="composer">
  <div class="head"><span>Reply as Sarah Chen · sarah@warpcareers.com</span><span class="sub">Sender cannot be changed</span></div>
  <div class="sub">Re: Founding sales at Warp</div>
  ${state === "newMessage" ? `<div class="sub" style="color:var(--foreground)">Dana wrote again while you were typing. Read it before sending.</div>` : ""}
  <div class="frow"><span class="fieldlab" style="margin:0">Your reply</span>${draftPill}<span class="fright">${state === "regenerating" ? `<span class="btn out sm off">${icon.spinner}Regenerating…</span>` : regenerateBtn()}${writeItMyselfBtn}</span></div>
  ${area}
  ${state === "regen" ? replyRegenPanel : ""}
  <div class="sub">Signs off as Sarah Chen, Head of Talent @ Warp. This does not restart the sequence.</div>
  ${state === "suppressed" ? `<div class="sub" style="color:var(--destructive)">Not sent: Dana is suppressed at Warp.</div>` : ""}
  <div class="frow"><span class="sub">Suppression is checked again before this goes out.</span><span class="fright"><span class="btn out${state === "sending" ? " off" : ""}">Discard</span>${
    state === "sending"
      ? `<span class="btn pri off">${icon.spinner}Sending…</span>`
      : `<span class="btn pri${drafting ? " off" : ""}">Send reply</span>`
  }</span></div>
</div>`;
};

/* ------------------------------------------------ K. Unmatched workspace */

export const unmatchedThread = (extra) => ({
  ...D.patelThread(),
  actions: null,
  extra,
});

export const unmatchedFooter = `<footer class="actions" aria-label="Decisions"><span class="btn out">Not a candidate</span></footer>`;

export const linkCardPending = `
<div class="banners" style="padding-top:0">
  <div class="card">
    <div><h3>Link to a candidate</h3><div class="desc">Searching published candidates on Sr SDR at Warp.</div></div>
    <span class="inp val" style="width:100%">${icon.search}<span>patel</span></span>
    <div style="display:flex;flex-direction:column;gap:.5rem">
      <div class="linkrow"><span class="avatar">JP</span><span class="who"><b>Jay Patel</b><span>AE at Notion · we wrote to jay.patel@hey.com</span></span><span class="btn out sm off">${icon.spinner}Linking…</span></div>
      <div class="linkrow" style="opacity:.5"><span class="avatar">AP</span><span class="who"><b>Anjali Patel</b><span>SDR at Airtable · we wrote to anjali.patel@fastmail.com</span></span><span class="btn out sm off">Link</span></div>
    </div>
  </div>
</div>`;

export const linkConfirm = `<div class="ovl"><div class="dlg sm">
  <div>
    <div class="dlgtitle">Link this reply to Jay Patel?</div>
    <div class="dlgdesc">Jay’s sequence will be marked replied and stopped, the reply will be labelled, and this address is kept as evidence. This cannot be undone here.</div>
  </div>
  <div class="dlgfoot"><span class="btn out">Cancel</span><span class="btn pri">Link</span></div>
</div></div>`;

export const notCandidate = `<div class="ovl"><div class="dlg sm">
  <div><div class="dlgtitle">Not a candidate</div></div>
  <div><span class="fieldlab">Why (optional)</span>${ta('style="min-height:3.5rem"', ph("A note for whoever finds this later"))}</div>
  <div class="dlgfoot"><span class="btn out">Cancel</span><span class="btn pri">Dismiss</span></div>
</div></div>`;

export const linkedConfirmation = `<div class="banners" style="padding-top:0">
  <div class="alert ok" role="status">${icon.circleCheck}<div>Linked to Jay Patel. Now classifying.<div class="act"><span class="linkbtn">Open thread</span></div></div></div>
</div>`;
