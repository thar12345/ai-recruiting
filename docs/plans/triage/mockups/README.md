# Triage — mockup source

| Field                    | Value                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| Status                   | `Drawn 2026-09-15 from screens.md; settled items folded in after the owner's review`      |
| Published canvas         | [Triage Inbox Mockups](https://claude.ai/artifact/FtCxBMTZw1RdjrpDWL3zCT) — 126 artboards |
| Contract                 | [`../screens.md`](../screens.md) is the authority; these files are its rendering          |
| Open choices             | [`../mockup-audit.md`](../mockup-audit.md)                                                |
| Verified repository base | `df7561e1acb37fc4549e746b0044e698f77855f1`                                                |

This is the source the Triage mockups are generated from, kept in the repository
so a later session can see how the screens are meant to look, and rebuild or
change them, without the original session's scratch directory or the published
link. **`screens.md` is the contract**; if the two ever disagree, `screens.md`
wins and these files are wrong.

Everything is drawn from the product's own vocabulary: the colour tokens and
type roles in `apps/web/src/app/globals.css`, the shadcn primitives in
`apps/web/src/components/ui`, the app shell in
`apps/web/src/components/product/app-shell.tsx`, and the Outreach components
these screens must sit beside (`features/outreach/components/`). No colour
literal and no font size here is invented; `css.mjs` says where each came from.

## Rebuild

```bash
cd docs/plans/triage/mockups
node build.mjs          # writes out/ — 126 .dc.html artboards plus canvas.json
```

`out/` is generated and is not committed. To look at the artboards without
publishing anything:

```bash
python3 -m http.server 8787       # from this directory, after build.mjs
# then open http://localhost:8787/one.html?f=Main&s=0.85
#   f = artboard file name (Main, TS15, R3, S9, "N decisions" …)
#   s = scale, w/h = frame size for the 768 and 390 artboards
```

To republish the canvas, a session with the `design` skill seeds a fresh payload
from every file in `out/` and publishes to the same artifact URL above. The
skill's helper is the only supported way to do that; do not hand-edit a
published page.

## The files

| File              | What it holds                                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `css.mjs`         | Every token, lifted from `globals.css` (light and dark), and the component styles built on them                             |
| `ui.mjs`          | The shell, tab bar, list, thread, message, alert and action-row renderers, plus the artboard wrapper                        |
| `data.mjs`        | The sample story from `screens.md` §2: Dana, Marcus, Priya, Ken, Lena, Tom, "J. Patel", Amira; Warp and Nimbus Health; Hayk |
| `parts.mjs`       | The dialogs, composers and panels, each parameterised by the state it is in, so a flow can draw every step                  |
| `statesA.mjs`     | Sections A–D (tabs and controls, list and rows, thread header, message history)                                             |
| `statesE.mjs`     | Sections E–F (in-thread banners, the action row)                                                                            |
| `statesG.mjs`     | Sections G–L (dialogs, composers, the Unmatched workspace, the tag popover)                                                 |
| `statesM.mjs`     | Sections M–N (empty, loading and unavailable; elsewhere in the app; what each decision writes on the Members card)          |
| `statesFlows.mjs` | The seven flows: what a press does, step by step, including how each one fails                                              |
| `build.mjs`       | Writes each artboard and the canvas layout: pages, positions and the sticky notes                                           |
| `one.html`        | Local viewer for one artboard                                                                                               |
| `preview.mjs`     | Writes `preview.html`, a contact sheet of every artboard                                                                    |

## What is drawn

126 artboards on 21 pages. Sections A–N are the screen states from
`screens.md`, one artboard each; the Flow pages are the journeys named in
`screens.md` § Flow states. An asterisk marks a state that also has responsive,
dark-theme or 200%-text artboards beside it.

| Page                            | Artboards | States                                                                        |
| ------------------------------- | --------: | ----------------------------------------------------------------------------- |
| A · Tabs and list controls      |         7 | TS1\*, TS2, TS3, TS4                                                          |
| B · List and rows               |         8 | TS5, TS6, TS7, TS8, TS9, TS10 (two tabs), TS11                                |
| C · Thread header and label     |         3 | TS12, TS13, TS14                                                              |
| D · Message history             |         7 | TS15\*, TS16, TS17, TS18                                                      |
| E · In-thread banners           |        12 | TS19–TS30                                                                     |
| F · The action row              |         8 | TS31\*, TS32, TS33, TS34, TS35                                                |
| G · Decline dialog              |         3 | TS36\*, TS37                                                                  |
| H · Not interested dialog       |         2 | TS38\*                                                                        |
| I · Submit composer             |         6 | TS39\*, TS40, TS41, TS42                                                      |
| J · Reply composer              |         4 | TS43\*, TS44                                                                  |
| K · Unmatched workspace         |         5 | TS45\*, TS46, TS47                                                            |
| L · Edge-case tag               |         1 | TS48                                                                          |
| M · Empty, loading, unavailable |         8 | TS49–TS56                                                                     |
| N · Elsewhere in the app        |         2 | The four surfaces that reach into Triage; the Members row after each decision |
| Flow · List controls            |         6 | C1–C6                                                                         |
| Flow · Relabel and tags         |         6 | L1–L6                                                                         |
| Flow · Reply                    |        11 | R1–R11                                                                        |
| Flow · Submit                   |        10 | S1–S10                                                                        |
| Flow · Decline                  |         5 | D1–D5                                                                         |
| Flow · Not interested           |         6 | N1–N6                                                                         |
| Flow · Unmatched                |         6 | U1–U6                                                                         |

Viewports: 1440 for every state; 768 and 390 for TS1, TS15, TS31, TS39, TS43
and TS45; dark for TS1, TS15 and TS38; 200% text for TS31 and TS36, where the
product's rem breakpoints genuinely put a 1440 screen into the stacked layout.

## Rules these artboards hold

Carried from `screens.md` so a change here can be checked against them:

- Every state is a pill or a word plus a colour, never colour alone.
- A disabled control shows its reason as text, not only on hover.
- The action row reads Submit · Decline · Reply · Not interested, in that
  order, with Not interested set apart and never Decline's twin.
- "Paused" never appears; a candidate hold is "Waiting". "Member" is
  capitalised and lowercase "member" never appears.
- Zero renders nothing; unavailable is never drawn as a zero.
- No toasts, no keyboard-shortcut hints, no sender picker on Reply, no
  rich-text toolbar, no LinkedIn channel pill.
- Sample data only, and obviously sample: no real candidate, Company or address
  appears in any artboard.
