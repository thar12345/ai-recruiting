import {
  writeFileSync,
  mkdirSync,
  rmSync,
  readdirSync,
  copyFileSync,
} from "node:fs";
import { artboard } from "./ui.mjs";
import { statesA } from "./statesA.mjs";
import { statesE } from "./statesE.mjs";
import { statesG } from "./statesG.mjs";
import { statesM, statesN } from "./statesM.mjs";
import { statesFlows } from "./statesFlows.mjs";

const OUT = new URL("./out/", import.meta.url);
try {
  rmSync(OUT, { recursive: true });
} catch {}
mkdirSync(OUT, { recursive: true });

const PAGES = [
  ["pA", "A · Tabs and list controls"],
  ["pB", "B · List and rows"],
  ["pC", "C · Thread header and label"],
  ["pD", "D · Message history"],
  ["pE", "E · In-thread banners"],
  ["pF", "F · The action row"],
  ["pG", "G · Decline dialog"],
  ["pH", "H · Not interested dialog"],
  ["pI", "I · Submit composer"],
  ["pJ", "J · Reply composer"],
  ["pK", "K · Unmatched workspace"],
  ["pL", "L · Edge-case tag"],
  ["pM", "M · Empty, loading, unavailable"],
  ["pN", "N · Elsewhere in the app"],
  ["fC", "Flow · List controls"],
  ["fL", "Flow · Relabel and tags"],
  ["fR", "Flow · Reply"],
  ["fS", "Flow · Submit"],
  ["fD", "Flow · Decline"],
  ["fN", "Flow · Not interested"],
  ["fU", "Flow · Unmatched"],
];

const NOTES = {
  pA: "A · Tab bar and list controls (TS1–TS4).\nTS1 is an anchor: the whole screen at 1440, plus dark, 768 and 390.\nOn every other artboard the regions a state does not change are faded, so the skeleton stays comparable.",
  pB: "B · The list and its rows (TS5–TS11).\nOne state pill per row, by the priority table in section B of the brief.\nTS10 needs two artboards: closed rows live in the tab they were closed in, and one list only ever shows one tab.",
  pC: "C · Thread header and label control (TS12–TS14).\nThe label is a select with its source in the description; a disabled control keeps its reason as text.",
  pD: "D · Message history (TS15–TS18).\nTS15 is an anchor: whole screen at 1440, plus dark, 768 and 390.",
  pE: "E · In-thread banners (TS19–TS30).\nBanners sit between the history and the action row and never replace it.",
  pF: "F · The action row (TS31–TS35).\nTS31 is an anchor: 1440, 768, 390 and 200% text.\nSubmit · Decline · Reply · Not interested, in that order, Not interested last with extra gap.",
  pG: "G · Decline dialog (TS36–TS37), with the 200%-text artboard.",
  pH: "H · Not interested dialog (TS38), light and dark.\nDeliberately not a twin of Decline: destructive confirm, different title, the suppression sentence always present.",
  pI: "I · Submit composer (TS39–TS42). Dialog at 1440; full-screen sheet at 768 and below.",
  pJ: "J · Reply composer (TS43–TS44). Inline, with the action row still visible.",
  pK: "K · Unmatched workspace (TS45–TS47), plus the after-linking confirmation the brief describes without numbering.",
  pL: "L · Edge-case tag (TS48). Tags never change the label, the tab or sending.",
  pM: "M · Empty, loading and unavailable (TS49–TS56).\nZero renders nothing; unavailable is never drawn as zero.",
  pN: "N · Elsewhere in the app. The brief gives these no TS ids.",
  fC: "Flow · List controls (C1–C6).\nWhat each control above the list does when you open it.",
  fL: "Flow · Relabel and tags (L1–L6).\nThe label is a guess a Member corrects in one click; a tag is a log entry and changes nothing.",
  fR: "Flow · Reply (R1–R11).\nPressing Reply through to a sent message, plus the three ways it can go wrong.",
  fS: "Flow · Submit (S1–S10).\nPressing Submit through to a closed thread awaiting client delivery.",
  fD: "Flow · Decline (D1–D5).\nWe said no: closes the thread with a reason and suppresses nobody.",
  fN: "Flow · Not interested (N1–N6).\nThey said no: closes the thread and suppresses across the Company, then waits for Instantly.",
  fU: "Flow · Unmatched (U1–U6).\nLinking a reply Instantly could not tie to anyone, or dismissing it.",
};

const all = [
  ...statesA,
  ...statesE,
  ...statesG,
  ...statesM,
  ...statesN,
  ...statesFlows,
];

const seen = new Set();
const artboards = [];
const annotations = [];
const ROW_LIMIT = 5200;
const GAP_X = 160;
const GAP_Y = 220;

for (const [pageId, pageName] of PAGES) {
  const items = all.filter((a) => a.page === pageId);
  let x = 0;
  let y = 0;
  let rowH = 0;
  annotations.push({
    id: `note-${pageId}`,
    page: pageId,
    x: 0,
    y: -190,
    w: 900,
    text: NOTES[pageId],
  });
  for (const a of items) {
    if (x > 0 && x + a.w > ROW_LIMIT) {
      x = 0;
      y += rowH + GAP_Y;
      rowH = 0;
    }
    const file = `${a.file}.dc.html`;
    if (seen.has(file.toLowerCase()))
      throw new Error(`duplicate artboard: ${file}`);
    seen.add(file.toLowerCase());
    writeFileSync(new URL(`./out/${file}`, import.meta.url), artboard(a));
    artboards.push({
      file,
      x,
      y,
      w: a.w,
      h: a.h,
      title: `${a.id} · ${a.title}`,
      page: pageId,
    });
    x += a.w + GAP_X;
    rowH = Math.max(rowH, a.h);
  }
}

const canvas = {
  artboards,
  annotations,
  pages: PAGES.map(([id, name]) => ({ id, name })),
  launch: { view: "canvas", page: "pA" },
};
writeFileSync(
  new URL("./out/canvas.json", import.meta.url),
  JSON.stringify(canvas, null, 2),
);

// The sidebar mark is the product's own asset, read in place rather than copied
// into the plan directory.
const logo = new URL(
  "../../../../apps/web/public/brand/provena-logo.png",
  import.meta.url,
);
try {
  copyFileSync(logo, new URL("./out/provena-logo.png", import.meta.url));
} catch {
  console.warn(
    "provena-logo.png not found; artboards will render without the sidebar mark",
  );
}
console.log(
  `${artboards.length} artboards, ${readdirSync(OUT).length} files written to out/`,
);
