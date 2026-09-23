// Render helpers. Every visible string here comes from the screen-requirements
// artifact (verbatim where it marks copy) or from its sample-data table.
import { CSS } from "./css.mjs";

const svg = (d, extra = "") =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;

export const icon = {
  briefcase: svg(
    '<path d="M12 12h.01"/><path d="M16 6V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M22 13a18.15 18.15 0 0 1-20 0"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  ),
  inbox: svg(
    '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  ),
  building: svg(
    '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
  ),
  settings: svg(
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33 1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  ),
  chevronDown: svg('<path d="m6 9 6 6 6-6"/>'),
  chevronUp: svg('<path d="m18 15-6-6-6 6"/>'),
  chevronRight: svg('<path d="m9 18 6-6-6-6"/>'),
  search: svg('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  x: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  more: svg(
    '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  ),
  back: svg('<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>'),
  panel: svg(
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  ),
  filter: svg('<path d="M3 6h18"/><path d="M7 12h10"/><path d="M10 18h4"/>'),
  info: svg(
    '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  ),
  warning: svg(
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  ),
  circleCheck: svg('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
  spinner: svg('<path d="M21 12a9 9 0 1 1-6.219-8.56"/>'),
  sparkles: svg(
    '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  ),
  mailOpen: svg(
    '<path d="M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0z"/><path d="m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10"/>',
  ),
  send: svg(
    '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
  ),
};

export const pill = (cls, text) => `<span class="pill ${cls}">${text}</span>`;

/* ------------------------------------------------------------------ shell */

function sidebar(badge) {
  const item = (ico, label, on, badgeHtml = "") =>
    `<div class="sb-item${on ? " on" : ""}">${ico}<span>${label}</span>${badgeHtml}</div>`;
  const badgeHtml =
    badge === null || badge === undefined
      ? ""
      : `<span class="sb-badge" aria-label="Triage, ${badge} unread">${badge}</span>`;
  return `<aside class="sb">
  <div class="sb-head"><div class="sb-brand"><img src="provena-logo.png" alt=""><span>Provena OS</span></div></div>
  <div class="sb-group">
    ${item(icon.briefcase, "Roles", false)}
    ${item(icon.inbox, "Triage", true, badgeHtml)}
    ${item(icon.building, "Companies", false)}
    ${item(icon.settings, "Settings", false)}
  </div>
  <div class="sb-foot"><div class="sb-user"><span class="avatar">HG</span><span>Hayk G.</span><span style="margin-left:auto;opacity:.6;display:flex">${icon.chevronUp}</span></div></div>
</aside>`;
}

const topbar = () =>
  `<div class="topbar"><span class="icobtn">${icon.panel}</span><img src="provena-logo.png" alt=""><span>Provena OS</span></div>`;

const pageHeader = () => `<header class="pagehead">
  <div><h1>Triage</h1><p>Every candidate reply, sorted so you can decide.</p></div>
</header>`;

/* -------------------------------------------------------------- tab bar */

function tabBar(spec) {
  const c = spec.counts ?? {};
  const t = (id, label) => {
    const n = c[id];
    const text = n === undefined || n === null ? label : `${label} · ${n}`;
    return `<div class="tab${spec.activeTab === id ? " on" : ""}">${text}</div>`;
  };
  const ct = spec.controls ?? {};
  let controls;
  if (ct.narrow) {
    controls = `<div class="ctls"><span class="sel">${icon.filter}<span>Filter</span></span></div>`;
  } else {
    const companyControl = ct.companyChip
      ? `<span class="pill sec" style="height:2rem;padding:0 .5rem 0 .75rem;border-radius:.5rem;font-size:var(--t-control);gap:.375rem">${ct.companyChip}<span style="display:flex;width:.875rem">${icon.x}</span></span>`
      : `<span class="sel ph"><span>All Companies</span>${icon.chevronDown}</span>`;
    const scopeMenu =
      ct.openMenu === "scope"
        ? `<div class="menu left"><div class="menuitem${(ct.scope ?? "My roles") === "My roles" ? " on" : ""}"><span class="tick">${(ct.scope ?? "My roles") === "My roles" ? icon.check : ""}</span><span>My roles</span></div><div class="menuitem${ct.scope === "All roles" ? " on" : ""}"><span class="tick">${ct.scope === "All roles" ? icon.check : ""}</span><span>All roles</span></div></div>`
        : "";
    const companyMenu =
      ct.openMenu === "company"
        ? `<div class="menu left" style="min-width:15rem"><div class="menuitem"><span class="tick"></span><span>All Companies</span></div><div class="menusep"></div><div class="menugroup">Warp</div><div class="menuitem sub"><span>Sr SDR</span><span class="desc">2</span></div><div class="menuitem sub"><span>Founding AE</span><span class="desc">0</span></div><div class="menugroup">Nimbus Health</div><div class="menuitem sub"><span>ML Engineer</span><span class="desc">1</span></div></div>`
        : "";
    controls = `<div class="ctls">
      <span class="relwrap"><span class="sel"><span>${ct.scope ?? "My roles"}</span>${icon.chevronDown}</span>${scopeMenu}</span>
      <span class="relwrap">${companyControl}${companyMenu}</span>
      <span class="inp${ct.search ? " val" : ""}">${icon.search}<span>${ct.search ? ct.search : "Search by name or email"}</span></span>
      <span class="check"><span class="cbox${ct.closed ? " on" : ""}">${ct.closed ? icon.check : ""}</span><span>Show closed</span></span>
    </div>`;
  }
  return `<div class="tabsbar">
  <div class="tabs">${t("interested", "Interested")}${t("notInterested", "Not interested")}${t("other", "Other")}<span class="tabs-sep"></span>${t("unmatched", "Unmatched")}</div>
  ${controls}
</div>`;
}

/* ----------------------------------------------------------------- list */

// A row reads like an inbox row: who wrote, when, what they said. A state that
// needs saying rides in front of the snippet as one badge, the way the Members
// table states a member's status, instead of floating on a line of its own.
export function row(r) {
  const cls = ["row", r.unread ? "unread" : "", r.selected ? "current" : ""]
    .filter(Boolean)
    .join(" ");
  return `<div class="${cls}">
    ${r.unread ? '<span class="dot"></span>' : ""}
    <div class="rowtop"><span class="rowname">${r.name}</span><span class="rowtime">${r.time}</span></div>
    <div class="rowline2">${r.pill ? pill(r.pill[0], r.pill[1]) : ""}<span class="snip">${r.you ? '<span class="you">You: </span>' : ""}${r.snippet}</span></div>
    ${r.note ? `<div class="rownote">${r.note}</div>` : ""}
  </div>`;
}

export function emptyBlock({ title, sub, link, icon: ico }) {
  return `<div class="emptywrap"><div class="emptybox">
    <div class="emptyhead">
      <span class="emptyicon">${ico ?? icon.mailOpen}</span>
      <b>${title}</b>
      ${sub ? `<span class="desc">${sub}</span>` : ""}
    </div>
    ${link ? `<span class="btn out sm">${link}</span>` : ""}
  </div></div>`;
}

function listPane(spec) {
  const l = spec.list ?? {};
  let inner;
  if (l.mode === "empty") {
    inner = emptyBlock(l);
  } else if (l.mode === "loading") {
    inner = `<div class="listscroll" aria-busy="true">${[
      "60%",
      "80%",
      "70%",
      "85%",
      "65%",
      "75%",
    ]
      .map(
        (w) =>
          `<div style="display:flex;flex-direction:column;gap:.375rem;padding:.5rem .625rem"><div class="sk" style="height:.75rem;width:${w}"></div><div class="sk" style="height:.625rem;width:90%"></div></div>`,
      )
      .join("")}</div>`;
  } else if (l.mode === "alert") {
    inner = `<div style="padding:.75rem">${alert("warn", l.text, l.action)}</div>`;
  } else {
    inner = `<div class="listscroll">${(l.groups ?? [])
      .map(
        (g) =>
          `<section class="grp"><h2>${g.title}</h2>${g.rows.map(row).join("")}</section>`,
      )
      .join(
        "",
      )}${l.more ? `<div style="padding:.25rem .5rem"><span class="btn out sm">Show more</span></div>` : ""}</div>`;
  }
  return `<aside class="listpane" aria-label="Reply list">${l.backBar ?? ""}${inner}</aside>`;
}

/* --------------------------------------------------------------- thread */

export function alert(tone, text, action) {
  const ico =
    tone === "warn"
      ? icon.warning
      : tone === "ok"
        ? icon.circleCheck
        : tone === "info"
          ? icon.info
          : icon.info;
  const actions = (Array.isArray(action) ? action : action ? [action] : []).map(
    (a) =>
      typeof a === "string"
        ? `<span class="btn out sm">${a}</span>`
        : `<span class="btn out sm">${a.icon ? icon[a.icon] : ""}${a.label}</span>`,
  );
  return `<div class="alert ${tone}" role="alert">${ico}<div>${text}${actions.length ? `<div class="act">${actions.join("")}</div>` : ""}</div></div>`;
}

// A message renders as a row in an email thread: who it is from and to, when it
// arrived, then the words that went out. The brief's sender-line strings are
// preserved exactly; they are only laid out across the row.
const initialsOf = (name) =>
  (name.match(/[A-Za-z]+/g) ?? ["?"])
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

// One message in the thread, laid out the way a mail client lays one out:
// avatar, sender and address, the date on the right, who it went to, the words.
function message(m) {
  if (m.raw) return m.raw;
  const parts = (m.meta ?? "")
    .split("·")
    .map((p) => p.trim())
    .filter(Boolean);
  const address = parts.find((p) => p.includes("@")) ?? "";
  const note = parts.find((p) => /^(Step|Reply sent)/.test(p)) ?? "";
  const when = parts.find((p) => p !== address && p !== note) ?? "";
  const initials = m.initials ?? initialsOf(m.from);
  if (m.collapsed) {
    return `<div class="msg collapsed"><span class="avatar sm">${initials}</span><span class="who">${m.from}</span><span class="snip">${m.snippet ?? (m.body ?? [""])[0]}</span><span class="when">${when}</span></div>`;
  }
  const second = [m.to ? `to ${m.to}` : "", note].filter(Boolean).join(" · ");
  const head = `<div class="hdr"><span class="who">${m.from}</span>${
    address ? `<span class="addr">&lt;${address}&gt;</span>` : ""
  }${(m.pills ?? []).map((p) => pill(p[0], p[1])).join("")}<span class="when">${when}</span></div>${
    second ? `<div class="sub">${second}${icon.chevronDown}</div>` : ""
  }`;
  const body = m.none
    ? `<p class="none">Message content not yet available. It usually arrives within a few minutes.</p>`
    : (m.body ?? []).map((p) => `<p>${p}</p>`).join("");
  const sig = m.sig ? `<p>${m.sig.join("<br>")}</p>` : "";
  const quoted = m.quoted
    ? `<span class="quotedbtn" aria-label="Show quoted text">···</span>`
    : "";
  return `<div class="msg ${m.dir === "in" ? "in" : "out"}"><span class="avatar">${initials}</span><div><div class="mhead">${head}</div><div class="bodytext">${body}${sig}</div>${quoted}</div></div>`;
}

function labelControl(lbl) {
  if (!lbl) return "";
  if (lbl.hidden) return "";
  const option = (name, desc) =>
    `<div class="menuitem${name === lbl.value ? " on" : ""}"><span class="tick">${name === lbl.value ? icon.check : ""}</span><span>${name}</span>${desc ? `<span class="desc">${desc}</span>` : ""}</div>`;
  const selectMenu = lbl.menuOpen
    ? `<div class="menu right">${option("Interested")}${option("Not interested")}${option("Other")}</div>`
    : "";
  const overflowMenu = lbl.overflowOpen
    ? `<div class="menu right"><div class="menuitem"><span class="tick"></span><span>Add a tag</span></div><div class="menuitem"><span class="tick"></span><span>Classify again</span></div><div class="menuitem"><span class="tick"></span><span>Open candidate</span></div></div>`
    : "";
  const tagPopover = lbl.tagOpen ? tagPanel(lbl.tagOpen) : "";
  const select = `<span class="relwrap"><span class="sel${lbl.disabled ? " off" : ""}" style="${lbl.disabled ? "opacity:.5;" : ""}"><span>${lbl.value}</span>${icon.chevronDown}</span>${selectMenu}</span>`;
  return `<div class="labelbox">
    <div class="labelrow"><span class="lab">Label</span>${select}<span class="relwrap"><span class="icobtn">${icon.more}</span>${overflowMenu}${tagPopover}</span></div>
    ${lbl.desc ? `<div class="labeldesc">${lbl.desc}</div>` : ""}
    ${lbl.confirm ? `<div class="labeldesc" style="color:var(--foreground);text-align:right">${lbl.confirm}</div>` : ""}
    ${
      lbl.note
        ? `<div class="labelrow"><span class="inp" style="min-width:12rem"><span>Add a note (optional)</span></span><span class="linkbtn linkpri">Save note</span></div>`
        : ""
    }
  </div>`;
}

function tagPanel(state) {
  const radio = (on, label) =>
    `<label class="chip"><span style="width:1rem;height:1rem;border-radius:999px;border:1px solid var(--input);flex:none;display:flex;align-items:center;justify-content:center;${on ? "border-color:var(--primary)" : ""}">${on ? '<span style="width:.5rem;height:.5rem;border-radius:999px;background:var(--primary)"></span>' : ""}</span><span>${label}</span></label>`;
  const address = typeof state === "string" ? state : "";
  return `<div class="menu right" style="width:20rem;padding:.625rem;display:flex;flex-direction:column;gap:.625rem">
    <div class="legend" style="margin:0">Add a tag</div>
    <div class="chips one" style="gap:.375rem">
      ${radio(true, "Alternate address")}${radio(false, "Referral")}${radio(false, "Third party replied")}${radio(false, "Machine reply")}${radio(false, "Other")}
    </div>
    ${address ? `<div><span class="fieldlab">Address they gave</span><span class="inp val" style="width:100%">${address}</span></div>` : ""}
    <div><span class="fieldlab">Detail (optional)</span><span class="inp" style="width:100%"><span>Detail (optional)</span></span></div>
    <div class="frow"><span class="fright"><span class="btn out sm">Cancel</span><span class="btn pri sm">Save tag</span></span></div>
  </div>`;
}

function threadHead(th) {
  return `<header class="thhead">
    <span class="avatar lg">${th.initials}</span>
    <div class="thwho">
      <h2>${th.name}${(th.pills ?? []).map((p) => pill(p[0], p[1])).join("")}</h2>
      <div class="thmeta">${th.meta}</div>
    </div>
    ${labelControl(th.label)}
  </header>`;
}

function actionRow(a) {
  if (!a) return "";
  if (a.closed) {
    return `<footer class="actions" aria-label="Decisions"><div class="closedline">${pill(a.closed.pill[0], a.closed.pill[1])}<span>${a.closed.text}</span>${a.closed.link ? `<span class="linkbtn linkpri">${a.closed.link}</span>` : ""}</div></footer>`;
  }
  const b = a.buttons ?? {};
  const btn = (key, label, cls, extra = "") => {
    const s = b[key] ?? {};
    const text = s.pending ? `${icon.spinner}${s.pending}` : label;
    return `<span class="btn ${cls}${s.off || s.pending ? " off" : ""}${extra}">${text}</span>`;
  };
  const reasons = (a.reasons ?? [])
    .map(
      (r) =>
        `<span>${r.text}${r.link ? ` <span class="linkbtn linkpri">${r.link}</span>` : ""}</span>`,
    )
    .join("");
  return `<footer class="actions" aria-label="Decisions">
    ${btn("submit", "Submit", "pri")}
    ${btn("decline", "Decline", "out")}
    ${btn("reply", "Reply", "out")}
    ${btn("notInterested", "Not interested", "bad", " last")}
    ${a.caption === false ? "" : '<span class="caption">Labels are guesses. Buttons are decisions.</span>'}
    ${reasons ? `<div class="reason">${reasons}</div>` : ""}
  </footer>`;
}

function threadPane(spec) {
  const th = spec.thread ?? {};
  if (th.mode === "select") {
    return `<section class="threadpane">${emptyBlock({ title: "Select a thread", sub: "Pick a reply on the left to read the conversation and decide." })}</section>`;
  }
  if (th.mode === "alert") {
    return `<section class="threadpane"><div style="padding:1rem">${alert("warn", th.text, th.action)}</div></section>`;
  }
  if (th.mode === "loading") {
    return `<section class="threadpane" aria-busy="true"><div style="padding:1rem;display:flex;flex-direction:column;gap:.75rem">
      <div class="sk" style="height:1rem;width:12rem"></div>
      <div class="sk" style="height:.75rem;width:18rem"></div>
      <div class="sk" style="height:4rem;width:60%;border-radius:.75rem;margin-top:1rem"></div>
      <div class="sk" style="height:4rem;width:60%;border-radius:.75rem;align-self:flex-end"></div>
      <div class="sk" style="height:3rem;width:55%;border-radius:.75rem"></div>
    </div></section>`;
  }
  if (th.mode === "notfound") {
    return `<section class="threadpane">${emptyBlock({ title: th.title, link: th.action, icon: icon.warning })}</section>`;
  }
  const banners = (th.banners ?? []).length
    ? `<div class="banners">${th.banners.map((b) => alert(b[0], b[1], b[2])).join("")}</div>`
    : "";
  const msgs = th.messages ?? [];
  const outboundFrom = msgs.find((m) => m.dir === "out")?.from;
  const recipient = (m) =>
    m.to ??
    (m.dir === "out" ? (th.toLabel ?? th.name) : (outboundFrom ?? th.toLabel));
  const counted = msgs.filter((m) => !m.raw).length;
  const subject = th.subject
    ? `<div class="subjectline">${th.subject}<span class="count">${counted} message${counted === 1 ? "" : "s"}</span></div>`
    : "";
  return `<section class="threadpane" aria-label="${th.name ?? "Thread"}">
    ${th.backBar ?? ""}
    <div class="rg rg-thead${dimCls(spec, "thead")}">${threadHead(th)}</div>
    <div class="rg rg-msgs${dimCls(spec, "msgs")}" style="flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column">
      ${subject}
      <div class="msgs">${th.notice ? `<div class="notice">${th.notice}</div>` : ""}${msgs
        .map((m) => message(m.raw ? m : { ...m, to: recipient(m) }))
        .join("")}</div>
    </div>
    ${banners ? `<div class="rg rg-banners${dimCls(spec, "banners")}">${banners}</div>` : ""}
    ${th.extra ?? ""}
    ${th.composer ? `<div class="rg rg-composer${dimCls(spec, "composer")}">${th.composer}</div>` : ""}
    <div class="rg rg-actions${dimCls(spec, "actions")}">${actionRow(th.actions)}</div>
  </section>`;
}

/* ------------------------------------------------------------ assembly */

// Every artboard draws the whole screen exactly as the app would render it.
function dimCls() {
  return "";
}

export function screen(spec) {
  const vp = spec.vp ?? "desktop";
  const narrow = vp === "390" || spec.narrowLayout === true;
  const showSidebar = vp === "desktop" || vp === "768";
  const stackPanes = narrow || vp === "768";
  const ctl = { ...(spec.controls ?? {}) };
  if (stackPanes) ctl.narrow = true;
  const s2 = { ...spec, controls: ctl };

  let ws;
  if (stackPanes) {
    const view = spec.stackView ?? "list";
    ws = `<div class="ws one">${view === "list" ? wrapRegion(s2, "list", listPane(s2)) : threadPane(s2)}</div>`;
  } else {
    ws = `<div class="ws">${wrapRegion(s2, "list", listPane(s2))}${threadPane(s2)}</div>`;
  }

  return `<div class="app${stackPanes ? " stack" : ""}" style="position:relative">
  ${showSidebar ? `<div class="rg rg-shell${dimCls(s2, "shell")}" style="display:flex">${sidebar(spec.badge === undefined ? 4 : spec.badge)}</div>` : ""}
  <div class="main">
    ${showSidebar ? "" : `<div class="rg rg-shell${dimCls(s2, "shell")}">${topbar()}</div>`}
    <div class="rg rg-shell${dimCls(s2, "shell")}">${pageHeader()}</div>
    <div class="rg rg-tabs${dimCls(s2, "tabs")}">${tabBar(s2)}</div>
    <div class="wsWrap">${ws}</div>
  </div>
  ${spec.overlay ?? ""}
</div>`;
}

function wrapRegion(spec, region, html) {
  return `<div class="rg rg-${region}${dimCls(spec, region)}" style="display:flex;min-width:0">${html}</div>`;
}

export function artboard({
  id,
  title,
  meta,
  spec,
  custom,
  theme = "light",
  scale = 1,
}) {
  const body = custom ?? screen(spec);
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Sans:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap">
  <style>html{font-size:${scale === 2 ? 32 : 16}px}${CSS}</style>
</helmet>
<div class="ab${theme === "dark" ? " dark" : ""}">
  <div class="strip"><span class="tsid">${id}</span><span class="ttl">${title}</span><span class="meta">${meta}</span></div>
  ${body}
</div>
</x-dc>
</body>
</html>
`;
}
