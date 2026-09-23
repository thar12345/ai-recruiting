// Slack integration mockups, generated from the screens doc (SL1–SL22, OS1–OS38).
// OS artboards are drawn with the Triage mockups' own shell, thread pane and
// tokens (docs/plans/triage/mockups), so they sit beside the reviewed Triage
// screens and the built product. Slack artboards draw Slack's message look.
// Sample data is the Triage set: Dana Fox (SDR II at Plaid) for Senior SDR at
// Warp, CPL Sarah Chen, hiring manager Jane Doe.
import { mkdirSync, writeFileSync } from "node:fs";

const T = new URL("./", import.meta.url).href;
const { CSS } = await import(`${T}css.mjs`);
const { icon, screen, pill } = await import(`${T}ui.mjs`);
const D = await import(`${T}data.mjs`);

const out = new URL("./out/project/", import.meta.url);
mkdirSync(out, { recursive: true });

const DESK = { w: 1440, h: 936 };

/* ------------------------------------------------------------ Slack look */
const SLACK_CSS = `
.sl{font-family:"Lato",ui-sans-serif,system-ui,sans-serif;background:#fff;color:#1d1c1d;font-size:15px;line-height:1.46;-webkit-font-smoothing:antialiased}
.sl .chan{display:flex;align-items:center;gap:8px;height:49px;padding:0 20px;border-bottom:1px solid #ddd;font-weight:900;font-size:18px}
.sl .chan .lock{width:16px;height:16px}
.sl .chan .sub{margin-left:auto;font-weight:400;font-size:13px;color:#616061}
.sl .msgs{padding:8px 20px 20px;display:flex;flex-direction:column;gap:4px}
.sl .m{display:grid;grid-template-columns:36px minmax(0,1fr);gap:8px;padding:8px 0}
.sl .m .av{width:36px;height:36px;border-radius:6px;background:#96693f;display:flex;align-items:center;justify-content:center}
.sl .m .av.grey{background:#616061}
.sl .m .av svg{width:20px;height:20px;color:#fff}
.sl .m .hd{display:flex;align-items:baseline;gap:6px}
.sl .m .hd b{font-weight:900}
.sl .m .hd .app{font-size:10px;font-weight:700;color:#616061;background:#f0f0f0;border-radius:3px;padding:1px 4px}
.sl .m .hd .t{font-size:12px;color:#616061}
.sl .ctx{font-size:13px;color:#616061;margin:2px 0}
.sl .sec{margin:6px 0}
.sl .sec b{font-weight:900}
.sl .lnk{color:#1264a3;text-decoration:none}
.sl .btns{display:flex;gap:8px;margin-top:10px}
.sl .sb{height:36px;padding:0 12px;border-radius:4px;border:1px solid #bbbaba;background:#fff;font:inherit;font-weight:700;font-size:15px;color:#1d1c1d}
.sl .sb.pri{background:#007a5a;border-color:#007a5a;color:#fff}
.sl .dec{margin-top:10px;display:flex;align-items:center;gap:6px}
.sl .mention{color:#1264a3;background:#e8f5fa;border-radius:3px;padding:0 2px}
.sl .rep{display:flex;align-items:center;gap:8px;margin-top:6px;font-size:13px;color:#1264a3;font-weight:700}
.sl .rep .avs{display:flex;gap:2px}
.sl .rep .avs i{display:block;width:20px;height:20px;border-radius:4px;background:#96693f}
.sl .rep .avs i.b{background:#f2a93b}
.sl .rep .when{color:#616061;font-weight:400}
.sl .eph{display:grid;grid-template-columns:36px minmax(0,1fr);gap:8px;padding:8px 0 8px 17px;background:#f8f8f8;border-left:3px solid #e8912d;margin-left:-20px}
.sl .eph .only{font-size:12px;color:#616061;display:flex;align-items:center;gap:4px;margin-top:2px}
.sl .eph .only svg{width:12px;height:12px}
.sl .thr{border-left:2px solid #ddd;margin-left:17px;padding-left:19px}
.sl .th-h{font-weight:900;margin:4px 0 2px}
.sl .th-line{margin:0 0 6px}
.sl .th-line b{font-weight:900}
.sl .th-line .t{font-size:12px;color:#616061;font-weight:400}
.sl .ext{margin:12px 20px 0;background:#fff8e6;border:1px solid #f3d99a;border-radius:6px;padding:8px 12px;font-size:13px;color:#616061}
.sl .ext b{color:#1264a3}
.sl .modal{width:520px;background:#fff;border-radius:12px;box-shadow:0 0 0 1px rgba(0,0,0,.13),0 18px 48px rgba(0,0,0,.35);display:flex;flex-direction:column}
.sl .mh{display:flex;align-items:center;justify-content:space-between;padding:20px 28px 12px}
.sl .mh h2{margin:0;font-size:22px;font-weight:900}
.sl .mh .x{width:36px;height:36px;border-radius:8px;display:flex;align-items:center;justify-content:center;color:#616061}
.sl .mh .x svg{width:20px;height:20px}
.sl .mb{padding:0 28px 8px;display:flex;flex-direction:column;gap:20px}
.sl .mb p{margin:0}
.sl .lab{font-weight:700;font-size:15px;margin-bottom:8px;display:block}
.sl .lab .opt{font-weight:400;color:#616061}
.sl .cbs{display:flex;flex-direction:column;gap:10px}
.sl .cb{display:flex;align-items:center;gap:10px;font-size:15px}
.sl .cb i{width:18px;height:18px;border:1px solid #868686;border-radius:4px;display:flex;align-items:center;justify-content:center;flex:none;background:#fff}
.sl .cb i.on{background:#1264a3;border-color:#1264a3;color:#fff}
.sl .cb i svg{width:14px;height:14px}
.sl .ta{min-height:88px;border:1px solid #868686;border-radius:4px;padding:8px 12px;font-size:15px;color:#616061}
.sl .ta.err{border-color:#e01e5a}
.sl .err{color:#e01e5a;font-size:13px;margin-top:6px;display:flex;align-items:center;gap:4px}
.sl .err svg{width:14px;height:14px}
.sl .mf{display:flex;justify-content:flex-end;gap:12px;padding:20px 28px 24px}
.sl .backdrop{position:absolute;inset:0;background:rgba(29,28,29,.5);display:flex;align-items:center;justify-content:center}
`;

const svg = {
  lock: `<svg class="lock" viewBox="0 0 20 20" fill="currentColor"><path d="M10 2a4 4 0 0 0-4 4v2H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1h-1V6a4 4 0 0 0-4-4zm-2 6V6a2 2 0 1 1 4 0v2H8z"/></svg>`,
  mark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18 12 5l8 13"/><path d="M8 14h8"/></svg>`,
  person: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>`,
  eye: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>`,
  x: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  warn: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>`,
  hash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/></svg>`,
  ext: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 13v6H5V6h6"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>`,
  tasks: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`,
  slack: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 3v6M15 15v6M3 15h6M15 9h6M9 15H6a3 3 0 1 0 3 3v-3zM15 9h3a3 3 0 1 0-3-3v3zM9 9H6a3 3 0 1 1 3-3v3zM15 15h3a3 3 0 1 1-3 3v-3z"/></svg>`,
  mail: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>`,
  users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-6-6.9"/></svg>`,
  building: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M5 21V5l7-2 7 2v16"/><path d="M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1"/></svg>`,
};

const slackShell = (inner, { w = 760, h = 520, thread = false } = {}) => `
<div class="sl" style="width:${w}px;height:${h}px;position:relative;overflow:hidden;display:flex;flex-direction:column">
  <div class="chan">${svg.lock}<span>provena-warp</span><span class="sub">${thread ? "Thread" : "3 members · 1 external"}</span></div>
  ${inner}
</div>`;

const botHead = `<div class="hd"><b>Provena</b><span class="app">APP</span><span class="t">9:14 AM</span></div>`;
const cardBody = (decision, { headline = true } = {}) => `
<div class="ctx">Senior SDR · submitted by Sarah at Provena</div>
<div class="sec"><b>Dana Fox</b>${headline ? "<br>SDR II at Plaid" : ""}</div>
<div class="sec">Interested and open to a move. Two years of outbound at Plaid with a consistent quota record, asked about the comp band and whether the role is remote before a first call.</div>
<div class="ctx"><a class="lnk" href="https://www.linkedin.com/in/example">LinkedIn</a></div>
${decision}`;
const pendingBtns = `<div class="btns"><button class="sb pri">Approve intro</button><button class="sb">Pass</button></div>`;
const decided = (text) => `<div class="dec">${text}</div>`;
const replies = (n, when) =>
  `<div class="rep"><span class="avs"><i></i><i class="b"></i></span>${n} replies <span class="when">Last reply ${when}</span></div>`;
const card = (decision, opts = {}) =>
  `<div class="m"><div class="av">${svg.mark}</div><div>${botHead}${cardBody(decision, opts)}${opts.replies ?? replies(4, "today at 9:15 AM")}</div></div>`;
const externalNote = `<div class="ext"><b>1 external person</b> is from Provena</div>`;
const slackCard = (decision, opts = {}) =>
  slackShell(`<div class="msgs">${card(decision, opts)}</div>${externalNote}`);
const ephemeral = (text) =>
  `<div class="eph"><div class="av">${svg.mark}</div><div>${botHead}<div>${text}</div><div class="only">${svg.eye} Only visible to you</div></div></div>`;
const modal = (title, body, submit) =>
  `<div class="modal"><div class="mh"><h2>${title}</h2><span class="x">${svg.x}</span></div><div class="mb">${body}</div><div class="mf"><button class="sb">Cancel</button><button class="sb pri">${submit}</button></div></div>`;
const cb = (on, label) =>
  `<div class="cb"><i class="${on ? "on" : ""}">${on ? svg.check : ""}</i>${label}</div>`;
const REASONS = [
  "Too senior for this seat",
  "Already been an AE",
  "Too senior",
  "Too junior",
  "Not the right background",
  "Compensation mismatch",
  "Location",
  "We already know this person",
];
const passBody = ({ ticked = [], note = "", error = false } = {}) => `
<p>Passing on <b>Dana Fox</b>. Tell us why, so the next candidates are closer.</p>
<div><span class="lab">Reasons</span><div class="cbs">${REASONS.map((l) => cb(ticked.includes(l), l)).join("")}</div>${error ? `<div class="err">${svg.warn} Pick a reason or tell us why below.</div>` : ""}</div>
<div><span class="lab">Anything else <span class="opt">(optional)</span></span><div class="ta ${error ? "err" : ""}">${note || "&nbsp;"}</div></div>`;
const approveBody = `<p>Approve an intro to <b>Dana Fox</b> for Senior SDR? Sarah at Provena will send it.</p><div><span class="lab">Note for Sarah <span class="opt">(optional)</span></span><div class="ta">&nbsp;</div></div>`;
const slackModal = (title, body, submit, h = 720) =>
  slackShell(
    `<div class="msgs" style="opacity:.55">${card(pendingBtns)}</div><div class="backdrop">${modal(title, body, submit)}</div>`,
    { h },
  );

const transcript = `<div class="msgs"><div class="m"><div class="av">${svg.mark}</div><div>${botHead}${cardBody(pendingBtns)}</div></div>
<div class="thr">
<div class="m"><div class="av">${svg.mark}</div><div>${botHead}
<div class="th-h">Email thread with Dana Fox, as of 22 Sep</div>
<div class="th-line"><b>Sarah Chen</b> <span class="t">· 2 Sep</span><br>Hi Dana, I'm building out the founding sales team at Warp and your outbound work at Plaid stood out. We're hiring one Senior SDR to own top of funnel end to end.</div>
<div class="th-line"><b>Sarah Chen</b> <span class="t">· 3 Sep</span><br>Floating this back up, Dana. Happy to walk you through how the team is set up before you decide anything.</div>
<div class="th-line"><b>Dana Fox</b> <span class="t">· 4 Sep 11:02</span><br>Thanks Sarah, this sounds interesting. What's the comp band, and is it remote? Happy to chat this week. My cell is 415 555 0148.</div>
</div></div>
<div class="m"><div class="av grey">${svg.person}</div><div><div class="hd"><b>Jane Doe</b><span class="t">10:02 AM</span></div><div>Strong profile. Do we know why they want to leave Plaid?</div></div></div>
</div></div>`;

/* --------------------------------------------------------------- OS look */
// The Triage sidebar, with the Tasks entry added after Triage and the logo
// image replaced by the inline mark (the mockup canvas carries no logo file).
const tasksItem = (on, n) =>
  `<div class="sb-item${on ? " on" : ""}">${svg.tasks}<span>Tasks</span>${n ? `<span class="sb-badge" aria-label="Tasks, ${n} open">${n}</span>` : ""}</div>`;
const mark = `<span style="width:1.5rem;height:1.5rem;border-radius:.375rem;background:var(--sidebar-primary);display:inline-flex;align-items:center;justify-content:center;color:#fff">${svg.mark}</span>`;
function patchShell(html, { on = "triage", tasks = 3 } = {}) {
  let h = html.replace(`<img src="provena-logo.png" alt="">`, mark);
  const companies = `<div class="sb-item">${icon.building}<span>Companies</span></div>`;
  h = h.replace(companies, `${tasksItem(on === "tasks", tasks)}${companies}`);
  if (on !== "triage") {
    h = h.replace(
      `<div class="sb-item on">${icon.inbox}<span>Triage</span>`,
      `<div class="sb-item">${icon.inbox}<span>Triage</span>`,
    );
    const target = {
      companies: `<div class="sb-item">${icon.building}<span>Companies</span>`,
      settings: `<div class="sb-item">${icon.settings}<span>Settings</span>`,
      roles: `<div class="sb-item">${icon.briefcase}<span>Roles</span>`,
    }[on];
    if (target)
      h = h.replace(
        target,
        target.replace('class="sb-item"', 'class="sb-item on"'),
      );
  }
  return h;
}

// A non-Triage page: the Triage shell with its page header and tab bar swapped
// for this page's header and content.
function osPage({ on, tasks = 3, title, sub = "", content, overlay = "" }) {
  const shell = screen(D.base({ thread: { mode: "select" } }));
  const header = `<header class="pagehead"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div></header>`;
  const start = shell.indexOf('<div class="rg rg-shell" style="display:flex">');
  const mainStart = shell.indexOf('<div class="main">');
  const sidebar = shell.slice(start, mainStart);
  return patchShell(
    `<div class="app" style="position:relative">${sidebar}<div class="main">${header}<div style="flex:1;min-height:0;overflow:hidden;background:var(--background)">${content}</div></div>${overlay}</div>`,
    { on, tasks },
  );
}

const btn = (cls, text) => `<span class="btn ${cls}">${text}</span>`;
const muted = (t) =>
  `<div style="font-size:var(--t-body);color:var(--muted-foreground)">${t}</div>`;
const line = (t) => `<div style="font-size:var(--t-body)">${t}</div>`;
// shadcn Card as the product renders it: header with title + description, optional action, content.
const cardBox = (title, desc, inner, action = "", icoTile = "") => `
<section style="border:1px solid var(--border);border-radius:.75rem;background:var(--card);display:flex;flex-direction:column;gap:1rem;padding:1.25rem">
<div style="display:flex;align-items:flex-start;gap:.75rem"><div style="display:flex;align-items:flex-start;gap:.75rem;flex:1;min-width:0">${icoTile}<div style="display:flex;flex-direction:column;gap:.125rem"><h2 style="margin:0;font-size:var(--t-section);font-weight:600;line-height:1.3">${title}</h2>${desc ? `<p style="margin:0;font-size:var(--t-body);color:var(--muted-foreground)">${desc}</p>` : ""}</div></div>${action}</div>
${inner ? `<div style="display:flex;flex-direction:column;gap:.75rem">${inner}</div>` : ""}</section>`;
const tile = (svgIcon, tone = "muted") =>
  `<span style="width:2rem;height:2rem;border-radius:.5rem;flex:none;display:inline-flex;align-items:center;justify-content:center;background:${tone === "ok" ? "color-mix(in oklch,var(--success) 12%,transparent)" : tone === "bad" ? "color-mix(in oklch,var(--destructive) 12%,transparent)" : "var(--muted)"};color:${tone === "ok" ? "var(--success)" : tone === "bad" ? "var(--destructive)" : "var(--muted-foreground)"}"><span style="width:1rem;height:1rem;display:inline-flex">${svgIcon}</span></span>`;
const dialog = (title, body, foot, w = 32) =>
  `<div class="ovl"><div class="dlg" style="width:${w}rem"><div class="dlgtitle">${title}</div>${body}<div class="dlgfoot">${foot}</div></div></div>`;
const field = (label, value, desc = "") =>
  `<div style="display:flex;flex-direction:column;gap:.25rem"><span class="fieldlab">${label}</span><span class="inp val" style="height:2.25rem">${value}</span>${desc ? `<span class="fielddesc">${desc}</span>` : ""}</div>`;
const chanHeader = (p) =>
  `<div style="display:flex;align-items:center;gap:.5rem;font-weight:600;font-size:var(--t-body)"><span style="width:1rem;height:1rem;display:inline-flex;color:var(--muted-foreground)">${svg.hash}</span>provena-warp ${p}</div>`;

// Company page as built: header with avatar, name and Active badge; left
// column Company Brain and Roles; right column the Slack channel card above
// Company operations (sending infrastructure and suppression).
function companyPage(channelInner, action = "", overlay = "") {
  const brain = cardBox(
    "Company Brain",
    "Researched 2 Sep · current",
    `${line("<b>What Warp does</b>")}${muted("Warp is a Series B payroll and compliance platform for startups, letting founders run payroll, benefits and state registrations from one place.")}${line("<b>Stage and funding</b>")}${muted("Series B, $50M led by Greenoaks in 2024; about 120 people.")}`,
    btn("out sm", "Edit"),
  );
  const roles = cardBox(
    "Roles",
    "Persisted recruiting work for this company.",
    `<div style="border:1px solid var(--border);border-radius:.5rem;overflow:hidden"><div style="display:grid;grid-template-columns:1fr 6rem 6rem;padding:.5rem .75rem;font-size:var(--t-table);font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);border-bottom:1px solid var(--border)"><span>Role</span><span>Status</span><span>Target</span></div><div style="display:grid;grid-template-columns:1fr 6rem 6rem;padding:.625rem .75rem;font-size:var(--t-body);align-items:center;border-bottom:1px solid var(--border)"><a class="linkbtn">Senior SDR</a>${pill("ok", "Active")}<span>3 / week</span></div><div style="display:grid;grid-template-columns:1fr 6rem 6rem;padding:.625rem .75rem;font-size:var(--t-body);align-items:center"><a class="linkbtn">Account Executive</a>${pill("sec", "Draft")}<span>3 / week</span></div></div>`,
  );
  const slack = cardBox(
    "Slack channel",
    "Where Warp sees candidate cards and decides.",
    channelInner,
    action,
  );
  const ops = cardBox(
    "Company operations",
    "Sending infrastructure and suppression for this company.",
    `${line("<b>Sending infrastructure</b>")}<div style="display:flex;align-items:center;gap:.5rem;font-size:var(--t-body)"><span>warpcareers.com</span>${pill("ok", "Ready")}<span style="color:var(--muted-foreground)">· 2 mailboxes · owned by Senior SDR</span></div>${line("<b>Suppression list</b>")}<div style="display:flex;align-items:center;justify-content:space-between;font-size:var(--t-body)"><span style="color:var(--muted-foreground)">2 people suppressed</span>${btn("out sm", "Add to suppression")}</div>`,
  );
  const content = `<div style="display:grid;gap:1rem;padding:1.5rem;grid-template-columns:minmax(0,1.2fr) minmax(20rem,1fr);align-content:start;height:100%;overflow:hidden"><div style="display:flex;flex-direction:column;gap:1rem;min-width:0">${brain}${roles}</div><div style="display:flex;flex-direction:column;gap:1rem;min-width:0">${slack}${ops}</div></div>`;
  return osPage({
    on: "companies",
    title: `<span style="display:inline-flex;align-items:center;gap:.75rem"><span class="avatar lg" style="background:var(--accent);color:var(--accent-foreground)">W</span>Warp ${pill("ok", "Active")}</span>`,
    content,
    overlay,
  });
}

/* --------------------------------------------------------------- Triage */
const triageThread = (banners, actions, composer) =>
  patchShell(
    screen(
      D.base({
        list: {
          groups: [
            D.groups.warpSdr([
              D.rows.dana({
                selected: true,
                unread: false,
                pill: ["ok", "Submitted"],
              }),
              D.rows.marcus(),
            ]),
          ],
        },
        thread: D.danaThread({
          label: { value: "Interested", desc: "Set by the assistant" },
          banners,
          actions,
          composer,
        }),
      }),
    ),
  );
const submitOff = (text) => ({
  buttons: { submit: { off: true } },
  reasons: [{ text }],
});
const closed = (pillSpec, text, link) => ({
  closed: { pill: pillSpec, text, link },
});
const introComposer = (
  text,
  caption,
  { empty = false } = {},
) => `<div class="composer">
  <div class="head"><span>Reply as Sarah Chen · sarah@warpcareers.com</span><span class="sub">Sender cannot be changed</span></div>
  <div class="sub">Re: Founding sales at Warp</div>
  <div class="frow"><span class="fieldlab" style="margin:0">Your reply</span>${empty ? "" : pill("info", "Intro from the template")}<span class="fright">${empty ? "" : `<span class="sub">${caption}</span>`}</span></div>
  <div class="ta" style="min-height:5.5rem">${text || `<span style="color:var(--muted-foreground)">${caption}</span>`}</div>
  <div class="sub">Signs off as Sarah Chen, Head of Talent @ Warp. This does not restart the sequence.</div>
  <div class="frow"><span class="sub">Suppression is checked again before this goes out.</span><span class="fright"><span class="btn out">Discard</span><span class="btn pri${empty ? " off" : ""}">Send reply</span></span></div>
</div>`;
const INTRO =
  "Hi Dana, good news — Warp would like to meet you. You can pick a time that suits you here: https://cal.com/warp/jane. Looking forward to it, Sarah";

/* ------------------------------------------------------------- artboard */
const wrap = ({ id, title, meta, body, w, h, slack }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${id} ${title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&family=Lato:wght@400;700;900&display=swap">
<style>${CSS}${SLACK_CSS}</style>
</helmet>
<div class="ab" style="width:${w}px;height:${h}px">
<div class="strip"><span class="tsid">${id}</span><span class="ttl">${title}</span><span class="meta">${meta}</span></div>
${body}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${w},"height":${h}}}'>
class Component extends DCLogic { renderVals() { return {}; } }
</script>
</body>
</html>
`;

const boards = [];
const add = (id, title, meta, body, size = DESK) =>
  boards.push({ id, title, meta, body, w: size.w, h: size.h + 36 });
const S = (h = 520) => ({ w: 760, h });

/* Slack */
add(
  "SL1",
  "Card, pending",
  "What Jane sees in #provena-warp",
  slackCard(pendingBtns),
  S(),
);
add(
  "SL1b",
  "Card, no headline",
  "B3: the line is simply absent",
  slackCard(pendingBtns, { headline: false }),
  S(),
);
add(
  "SL2",
  "Card, approved",
  "After Jane approves",
  slackCard(
    decided(
      `✅ <b>Approved</b> by <span class="mention">@Jane Doe</span> · 22 Sep`,
    ),
  ),
  S(),
);
add(
  "SL3",
  "Card, passed",
  "Picked reasons only; typed text stays in the OS",
  slackCard(
    decided(
      `⛔ <b>Passed</b> by <span class="mention">@Jane Doe</span> · 22 Sep · Too senior for this seat, Compensation mismatch`,
    ),
  ),
  S(),
);
add(
  "SL4",
  "Card, withdrawn",
  "CPL withdrew, or the Role was archived",
  slackCard(decided(`⏹ <b>Withdrawn</b> by Provena · 22 Sep`)),
  S(),
);
add(
  "SL5",
  "Transcript thread",
  "First reply under the card, as stored (K9)",
  slackShell(transcript, { w: 760, h: 760, thread: true }),
  S(760),
);
add(
  "SL7",
  "Decision line in thread",
  "Followers are notified",
  slackShell(
    `<div class="msgs">${card(decided(`✅ <b>Approved</b> by <span class="mention">@Jane Doe</span> · 22 Sep`), { replies: "" })}<div class="thr"><div class="m"><div class="av">${svg.mark}</div><div>${botHead}<div>Approved. Sarah will send the intro from here.</div></div></div></div></div>`,
    { thread: true },
  ),
  S(560),
);
add(
  "SL10",
  "Approve window",
  "Opens on the button's trigger",
  slackModal("Approve intro", approveBody, "Approve"),
  S(720),
);
add(
  "SL13",
  "Pass window, open",
  "Brain anti-patterns, fixed reasons, then already-known",
  slackModal("Pass", passBody(), "Pass", 860),
  S(860),
);
add(
  "SL15",
  "Pass window, empty submit refused",
  "Error under Reasons; window stays open",
  slackModal("Pass", passBody({ error: true }), "Pass", 860),
  S(860),
);
add(
  "SL16",
  "Pass window, filled",
  "Two reasons and a line",
  slackModal(
    "Pass",
    passBody({
      ticked: ["Too senior for this seat", "Compensation mismatch"],
      note: "Great person, but the band we can offer is below what they asked for.",
    }),
    "Pass",
    860,
  ),
  S(860),
);
add(
  "SL19",
  "Private reply, Provena member pressed",
  "Only the presser sees it (E6)",
  slackShell(
    `<div class="msgs">${card(pendingBtns)}${ephemeral("Only the client decides on a candidate. If Warp told you their decision, record it in Provena OS.")}</div>`,
    { h: 620 },
  ),
  S(620),
);
add(
  "SL20",
  "Private reply, already decided",
  "A race, or the card's update failed",
  slackShell(
    `<div class="msgs">${card(decided(`⛔ <b>Passed</b> by <span class="mention">@Jane Doe</span> · 22 Sep · Too senior for this seat`))}${ephemeral("Dana Fox was already passed on by Jane Doe.")}</div>`,
    { h: 620 },
  ),
  S(620),
);

/* OS: Company page */
add(
  "OS1",
  "Company page, not connected",
  "Slack channel card, one primary control",
  companyPage(
    `${line("<b>No Slack channel yet.</b>")}${muted("Provena creates a private channel and invites Warp's hiring manager by email. Cards for this Company are held until they join.")}<div>${btn("pri sm", "Connect Slack channel")}</div>`,
  ),
);
add(
  "OS2",
  "Connect dialog",
  "Name and email prefilled",
  companyPage(
    `${line("<b>No Slack channel yet.</b>")}${muted("Provena creates a private channel and invites Warp's hiring manager by email.")}`,
    "",
    dialog(
      "Connect Warp's Slack channel",
      `<div style="display:flex;flex-direction:column;gap:1rem;padding:.5rem 0">${field("Channel name", "provena-warp", "Letters, digits and dashes. Private in Provena's workspace.")}${field("Invite by email", "jane@warp.com", "Warp's hiring manager. Slack emails them an invitation to join.")}</div>`,
      `${btn("ghost", "Cancel")}${btn("pri", "Create and invite")}`,
    ),
  ),
);
add(
  "OS3",
  "Invitation pending",
  "Cards held until someone from Warp joins (A8)",
  companyPage(
    `${chanHeader(pill("warn", "Waiting for Warp"))}${muted("Invitation sent to jane@warp.com on 22 Sep. Cards are held until someone from Warp joins.")}${muted("If Warp's Slack admin has to approve connections, ask them to accept Provena.")}<div>${btn("out sm", "Resend invitation")}</div>`,
  ),
);
add(
  "OS4",
  "Invitation declined",
  "",
  companyPage(
    `${chanHeader(pill("bad", "Declined"))}${muted("Warp declined the invitation on 22 Sep.")}<div>${btn("pri sm", "Send a new invitation")}</div>`,
  ),
);
add(
  "OS5",
  "Connected",
  "Checked every five minutes",
  companyPage(
    `${chanHeader(pill("ok", "Connected"))}${muted("Warp joined on 22 Sep · 2 people from Warp · checked 5 minutes ago.")}<div style="display:flex;gap:.75rem;align-items:center">${btn("out sm", "Add a person from Warp")}<a class="linkbtn" style="display:inline-flex;align-items:center;gap:.25rem">Open in Slack <span style="width:.875rem;height:.875rem;display:inline-flex">${svg.ext}</span></a></div>`,
    `<span class="icobtn">${icon.more}</span>`,
  ),
);
add(
  "OS6",
  "Add person dialog",
  "Search over Warp's directory (A10)",
  companyPage(
    `${chanHeader(pill("ok", "Connected"))}${muted("Warp joined on 22 Sep · 2 people from Warp.")}`,
    "",
    dialog(
      "Add a person from Warp",
      `<div style="display:flex;flex-direction:column;gap:.5rem;padding:.5rem 0">${field("Search Warp's people", "tom")}<div class="menu" style="position:static;box-shadow:none;border:1px solid var(--border)"><div class="menuitem on"><span class="avatar">TB</span> Tom Becker <span style="color:var(--muted-foreground)">· Co-founder</span></div><div class="menuitem"><span class="avatar">TO</span> Tomasz Olek <span style="color:var(--muted-foreground)">· Engineering Manager</span></div></div></div>`,
      `${btn("ghost", "Cancel")}${btn("pri", "Add to channel")}`,
    ),
  ),
);
add(
  "OS7",
  "Unhealthy, bot removed",
  "Found by the check, not an event (spike finding 1)",
  companyPage(
    `${chanHeader(pill("bad", "Needs attention"))}${line("Provena's bot was removed from the channel.")}${muted("Cards for Warp are held until this is fixed. Checked 2 minutes ago.")}<div style="display:flex;gap:.5rem">${btn("out sm", "Check again")}${btn("out sm", "Replace channel")}</div>`,
  ),
);
add(
  "OS8",
  "Replace dialog",
  "Old cards stay decidable",
  companyPage(
    `${chanHeader(pill("bad", "Needs attention"))}${line("Warp disconnected from the channel.")}`,
    "",
    dialog(
      "Replace Warp's Slack channel",
      `<div style="display:flex;flex-direction:column;gap:1rem;padding:.5rem 0">${muted("Cards already posted stay in the old channel and can still be decided there. New cards go to the new channel.")}${field("Channel name", "provena-warp-2")}${field("Invite by email", "jane@warp.com")}</div>`,
      `${btn("ghost", "Cancel")}${btn("pri", "Create and invite")}`,
    ),
  ),
);

/* OS: Tasks */
const taskRow = (sentence, sub, age, open = "") =>
  `<div style="display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:.75rem;align-items:center;padding:.75rem 1rem;border-bottom:1px solid var(--border)"><div><div style="font-size:var(--t-body);font-weight:500">${sentence}</div><div class="snip" style="margin-top:.125rem">${sub}</div>${open}</div><span class="rowtime">${age}</span><span class="icobtn" aria-label="Dismiss">${icon.x}</span></div>`;
add(
  "OS11",
  "Tasks page",
  "Sidebar entry with count; rows link to the work",
  osPage({
    on: "tasks",
    tasks: 4,
    title: "Tasks",
    sub: "Things Slack made necessary. Rows close themselves when the work is done.",
    content: `<div style="padding:1.5rem"><div style="border:1px solid var(--border);border-radius:.75rem;overflow:hidden;background:var(--card)">
${taskRow("Warp approved Dana Fox — send the intro", "Senior SDR · Warp", "2h")}
${taskRow("Marcus Webb's card has waited 3 days — chase Warp", "Senior SDR · Warp", "3d", `<div style="margin-top:.5rem;padding:.625rem .75rem;background:var(--secondary);border-radius:.5rem;font-size:var(--t-body);display:flex;gap:.75rem;align-items:flex-start"><span style="flex:1">Hi Jane, Marcus Webb has been waiting for a decision since 19 Sep. Could you take a look when you get a moment?</span>${btn("out sm", `${svg.copy} Copy`)}</div>`)}
${taskRow("Warp passed on Ken Adeyemi — too senior", "Senior SDR · Warp", "1d")}
${taskRow("Could not deliver Priya Nair's card — bot not in channel", "Head of Design · Northwind", "4h")}
</div><div style="margin-top:1rem;font-size:var(--t-body);color:var(--muted-foreground);display:flex;align-items:center;gap:.25rem">${icon.chevronRight}Dismissed this week (2)</div></div>`,
  }),
);
add(
  "OS12",
  "Tasks page, empty",
  "",
  osPage({
    on: "tasks",
    tasks: 0,
    title: "Tasks",
    content: `<div class="emptywrap" style="height:100%"><div class="emptybox"><div class="emptyhead"><span class="emptyicon">${svg.tasks}</span><b>Nothing needs you right now.</b><span class="desc">Client decisions, deliveries that failed and cards waiting too long show up here.</span></div></div></div>`,
  }),
);

/* OS: Triage thread */
add(
  "OS18",
  "Triage thread, with Warp",
  "Pending; Withdraw available",
  triageThread(
    [
      [
        "ok",
        `<b>With Warp since 22 Sep · 2 days.</b> <span class="linkbtn linkpri">Open card in Slack</span>`,
        "Withdraw",
      ],
    ],
    submitOff("Submit is off while a card is with Warp."),
  ),
);
add(
  "OS18w",
  "Withdraw confirmation",
  "",
  triageThread(
    [["ok", `<b>With Warp since 22 Sep · 2 days.</b>`, "Withdraw"]],
    submitOff("Submit is off while a card is with Warp."),
  ).replace(
    "</div>\n</div>",
    `${dialog("Withdraw Dana Fox's card?", `<div class="dlgdesc">The card in Slack will show as withdrawn and lose its buttons. The thread stays. You can submit Dana again later.</div>`, `${btn("ghost", "Cancel")}${btn("bad", "Withdraw")}`, 26)}</div>\n</div>`,
  ),
);
add(
  "OS16",
  "Triage thread, posting",
  "Card being posted or retried (B7)",
  triageThread(
    [["info", `<b>Submitted by Sarah on 22 Sep · Posting to Slack…</b>`]],
    submitOff("Submit is off while a card is being delivered."),
  ),
);
add(
  "OS15",
  "Triage thread, waiting for the channel",
  "Held until Warp joins (A8)",
  triageThread(
    [
      [
        "info",
        `<b>Submitted by Sarah on 22 Sep · Waiting for Warp to join Slack.</b>`,
        "Open Company page",
      ],
    ],
    submitOff("Submit is off while a card is being delivered."),
  ),
);
add(
  "OS17",
  "Triage thread, could not deliver",
  "Retries exhausted; reason from the closed set",
  triageThread(
    [
      [
        "warn",
        `<b>Submitted by Sarah on 22 Sep · Could not deliver: bot not in channel.</b>`,
        ["Retry", "Open Company page"],
      ],
    ],
    submitOff("Submit is off while a card is being delivered."),
  ),
);
add(
  "OS20",
  "Triage thread, approved + intro composer",
  "Composer opens by itself, prefilled from the template",
  triageThread(
    [
      [
        "ok",
        `<b>Approved by Jane Doe on 24 Sep.</b><div style="margin-top:.25rem;color:var(--muted-foreground)">“Let's move fast on this one.”</div><div style="margin-top:.25rem"><span class="linkbtn linkpri">Record a correction</span></div>`,
      ],
    ],
    {
      buttons: {
        submit: { off: true },
        decline: { off: true },
        notInterested: { off: true },
        reply: { off: true },
      },
      reasons: [
        {
          text: "Send the intro below. Other decisions are off: Warp approved Dana.",
        },
      ],
    },
    introComposer(INTRO, "Edit freely"),
  ),
);
add(
  "OS25",
  "Triage thread, approved, no scheduling link",
  "Composer empty until the Role has a link",
  triageThread(
    [
      [
        "ok",
        `<b>Approved by Jane Doe on 24 Sep.</b><div style="margin-top:.25rem">This Role has no scheduling link yet. <span class="linkbtn linkpri">Add one on the Role overview</span></div>`,
      ],
    ],
    {
      buttons: {
        submit: { off: true },
        decline: { off: true },
        notInterested: { off: true },
        reply: { off: true },
      },
      reasons: [
        { text: "Send the intro below once the Role has a scheduling link." },
      ],
    },
    introComposer(
      "",
      "Add the Role's scheduling link first, then write the intro here.",
      { empty: true },
    ),
  ),
);
add(
  "OS26",
  "Triage thread, intro sent",
  "Task closed; Dana reads Introduced",
  triageThread(
    [["ok", `<b>Approved by Jane Doe on 24 Sep.</b> Intro sent 24 Sep.`]],
    closed(
      ["ok", "Introduced"],
      "Intro sent by Sarah on 24 Sep.",
      "View intro",
    ),
  ),
);
add(
  "OS21",
  "Triage thread, passed",
  "Typed text quoted here, never in Slack",
  triageThread(
    [
      [
        "warn",
        `<b>Passed by Jane Doe on 24 Sep · Too senior for this seat, Compensation mismatch.</b><div style="margin-top:.25rem;color:var(--muted-foreground)">“Great person, but the band we can offer is below what they asked for.”</div><div style="margin-top:.25rem"><span class="linkbtn linkpri">Record a correction</span></div>`,
      ],
    ],
    closed(["bad", "Passed"], "Warp passed on Dana for this Role."),
  ),
);
add(
  "OS21b",
  "Triage thread, passed as already known",
  "Second line; Dana suppressed at Warp (D8)",
  triageThread(
    [
      [
        "warn",
        `<b>Passed by Jane Doe on 24 Sep · We already know this person.</b><div style="margin-top:.25rem">Dana Fox was added to Warp's do-not-contact list.</div>`,
      ],
    ],
    closed(
      ["bad", "Passed"],
      "Dana is suppressed at Warp.",
      "Open Company page",
    ),
  ),
);
add(
  "OS22",
  "Triage thread, withdrawn",
  "Submit available again",
  triageThread([["info", `<b>Withdrawn by Sarah on 23 Sep.</b>`]], {
    buttons: {},
  }),
);
add(
  "OS23",
  "Triage thread, correction recorded",
  "Beneath the original, never replacing it (E7)",
  triageThread(
    [
      [
        "warn",
        `<b>Passed by Jane Doe on 24 Sep · Too senior for this seat.</b>`,
      ],
      [
        "info",
        `<b>Correction recorded by Sarah on 25 Sep on Warp's word: approve.</b><div style="margin-top:.25rem;color:var(--muted-foreground)">“Jane called: she wants to meet Dana after all.”</div>`,
      ],
    ],
    {
      buttons: {
        submit: { off: true },
        decline: { off: true },
        notInterested: { off: true },
        reply: { off: true },
      },
      reasons: [{ text: "Send the intro below." }],
    },
    introComposer(INTRO, "Edit freely"),
  ),
);
add(
  "OS23d",
  "Correction dialog",
  "Creates no client feedback",
  triageThread(
    [
      [
        "warn",
        `<b>Passed by Jane Doe on 24 Sep · Too senior for this seat.</b>`,
      ],
    ],
    closed(["bad", "Passed"], "Warp passed on Dana for this Role."),
  ).replace(
    "</div>\n</div>",
    `${dialog("Record Warp's correction", `<div style="display:flex;flex-direction:column;gap:1rem;padding:.5rem 0"><div style="display:flex;gap:1rem"><span class="check"><span class="cbox on" style="border-radius:999px">${icon.check}</span>Approve</span><span class="check"><span class="cbox" style="border-radius:999px"></span>Pass</span></div>${field("What Warp said", "Jane called: she wants to meet Dana after all.")}</div>`, `${btn("ghost", "Cancel")}${btn("pri", "Record")}`, 28)}</div>\n</div>`,
  ),
);

/* OS: Settings, as built: Members left; connection cards right */
const conn = (name, desc, status, statusPill, tone, ico, inner) =>
  cardBox(name, desc, inner, statusPill, tile(ico, tone));
add(
  "OS36",
  "Settings, Slack card",
  "Replaces the placeholder; same card shape as Instantly",
  osPage({
    on: "settings",
    title: "Settings",
    content: `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;padding:1.5rem;align-content:start;height:100%;overflow:hidden">
${cardBox("Members", "Who can sign in to Provena OS.", `<div style="display:flex;flex-direction:column;gap:.5rem;font-size:var(--t-body)"><div style="display:flex;justify-content:space-between"><span>sarah@useprovena.ai</span>${pill("ok", "Active")}</div><div style="display:flex;justify-content:space-between"><span>hayk@useprovena.ai</span>${pill("ok", "Active")}</div><div style="display:flex;justify-content:space-between"><span>tharsihan@useprovena.ai</span>${pill("ok", "Active")}</div></div>`, btn("out sm", "Add member"))}
<div style="display:flex;flex-direction:column;gap:1rem">
${conn("Instantly", "Sending domains, mailbox warm-up, campaign sending and email replies.", "ok", pill("ok", "Connected"), "ok", svg.mail, muted("Last checked 3 minutes ago · 6 mailboxes warming, 4 ready."))}
${conn(
  "Slack — Provena agent",
  "Submission cards, client decisions, and Connect thread sync.",
  "ok",
  pill("ok", "Connected"),
  "ok",
  svg.slack,
  `${muted("Provena bot in workspace Provena · checked 5 minutes ago.")}${line("<b>Slack Connect channels</b>")}<div style="border:1px solid var(--border);border-radius:.5rem;overflow:hidden;font-size:var(--t-body)">
<div style="display:flex;justify-content:space-between;padding:.5rem .75rem;border-bottom:1px solid var(--border)"><a class="linkbtn">#provena-warp · Warp</a>${pill("ok", "Connected")}</div>
<div style="display:flex;justify-content:space-between;padding:.5rem .75rem;border-bottom:1px solid var(--border)"><a class="linkbtn">#provena-northwind · Northwind</a>${pill("bad", "Needs attention")}</div>
<div style="display:flex;justify-content:space-between;padding:.5rem .75rem"><a class="linkbtn">#provena-acme · Acme</a>${pill("warn", "Waiting for Acme")}</div></div>`,
)}
${conn("HeyReach", "LinkedIn replies, read-only.", "sec", pill("sec", "Not connected"), "muted", svg.users, muted("Comes in a later project."))}
</div></div>`,
  }),
);
add(
  "OS35",
  "Settings, Slack not configured",
  "Gate off (H3)",
  osPage({
    on: "settings",
    title: "Settings",
    content: `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;padding:1.5rem;align-content:start;height:100%;overflow:hidden">
${cardBox("Members", "Who can sign in to Provena OS.", muted("3 active Members."), btn("out sm", "Add member"))}
<div style="display:flex;flex-direction:column;gap:1rem">
${conn("Instantly", "Sending domains, mailbox warm-up, campaign sending and email replies.", "ok", pill("ok", "Connected"), "ok", svg.mail, muted("Last checked 3 minutes ago."))}
${conn("Slack — Provena agent", "Submission cards, client decisions, and Connect thread sync.", "sec", pill("sec", "Not configured"), "muted", svg.slack, muted("Set SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET on the web deployment to enable client approvals."))}
</div></div>`,
  }),
);

/* OS: Outreach Members rows */
add(
  "OS30",
  "Outreach Members row, detail lines",
  "Status badge stays Replied; only the line moves (G3)",
  osPage({
    on: "roles",
    title: `<span style="display:inline-flex;align-items:center;gap:.75rem">Senior SDR ${pill("ok", "Active")}</span>`,
    sub: "Warp · Outreach · Members",
    content: `<div style="padding:1.5rem"><div style="border:1px solid var(--border);border-radius:.75rem;overflow:hidden;background:var(--card)"><div style="display:grid;grid-template-columns:10rem 8rem minmax(0,1fr);padding:.5rem 1rem;font-size:var(--t-table);font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);border-bottom:1px solid var(--border)"><span>Member</span><span>Status</span><span>Detail</span></div>
${[
  ["Dana Fox", "Submitted 22 Sep · waiting for Warp to join Slack."],
  ["Marcus Webb", "Submitted 22 Sep · could not deliver."],
  ["Ken Adeyemi", "With Warp · 2d."],
  ["Lena Ortiz", "Approved 24 Sep."],
  ["Amira Haddad", "Passed 24 Sep · too senior."],
  ["Tom Becker", "Withdrawn 23 Sep."],
]
  .map(
    ([n, l]) =>
      `<div style="display:grid;grid-template-columns:10rem 8rem minmax(0,1fr);padding:.625rem 1rem;font-size:var(--t-body);align-items:center;border-bottom:1px solid var(--border)"><span>${n}</span><span>${pill("ok", "Replied")}</span><span><a class="linkbtn">in Triage</a> <span style="color:var(--muted-foreground)">· ${l}</span></span></div>`,
  )
  .join("")}
</div></div>`,
  }),
);

/* ---------------------------------------------------------------- index */
const groups = [
  ["Slack — the card", ["SL1", "SL1b", "SL2", "SL3", "SL4", "SL5", "SL7"]],
  [
    "Slack — the windows and private replies",
    ["SL10", "SL13", "SL15", "SL16", "SL19", "SL20"],
  ],
  [
    "OS — Company page, Slack channel card",
    ["OS1", "OS2", "OS3", "OS4", "OS5", "OS6", "OS7", "OS8"],
  ],
  ["OS — Tasks", ["OS11", "OS12"]],
  [
    "OS — Triage thread after Submit",
    [
      "OS15",
      "OS16",
      "OS17",
      "OS18",
      "OS18w",
      "OS20",
      "OS25",
      "OS26",
      "OS21",
      "OS21b",
      "OS22",
      "OS23",
      "OS23d",
    ],
  ],
  ["OS — Settings and Outreach", ["OS36", "OS35", "OS30"]],
];
const index = {
  v: 3,
  createdOnFiles: { v: 1, at: new Date().toISOString() },
  title: "Slack Integration Mockups",
  launch: { view: "canvas" },
  pages: [],
  boards: {},
  order: [],
  notes: {},
  designSystems: [],
};
const gap = 80,
  perRow = 3;
let y = 0;
for (const [label, ids] of groups) {
  index.notes[`n${Object.keys(index.notes).length + 1}`] = {
    x: 0,
    y: y - 240,
    text: label,
    kind: "title1",
    maxW: 4600,
  };
  let x = 0,
    rowY = y,
    rowH = 0,
    n = 0;
  for (const id of ids) {
    const b = boards.find((bb) => bb.id === id);
    if (n === perRow) {
      x = 0;
      rowY += rowH + gap;
      rowH = 0;
      n = 0;
    }
    const name = `${b.id}.dc.html`;
    index.boards[name] = {
      x,
      y: rowY,
      w: b.w,
      h: b.h,
      title: `${b.id} · ${b.title}`,
    };
    index.order.push(name);
    writeFileSync(new URL(name, out), wrap(b));
    x += b.w + gap;
    rowH = Math.max(rowH, b.h);
    n++;
  }
  y = rowY + rowH + 120 + 240;
}
writeFileSync(new URL("canvas.json", out), JSON.stringify(index, null, 2));
console.log(`${boards.length} artboards`);
