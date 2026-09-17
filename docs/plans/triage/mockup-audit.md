# Triage — mockup audit

| Field                    | Value                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Reviewed with the product owner 2026-09-15; settled items folded into screens.md and requirements.md; W1–W5, V9 and O1 reconciled with the audit 2026-09-16` |
| Canvas                   | [Triage Inbox Mockups](https://claude.ai/artifact/FtCxBMTZw1RdjrpDWL3zCT) — 126 artboards                                                                     |
| Long form                | [Triage Mockup Audit](https://claude.ai/artifact/GiUxFScFaHArPUjftVjXQQ) — the same 52 choices with the reasoning in full                                     |
| Companions               | [`screens.md`](./screens.md), [`requirements.md`](./requirements.md)                                                                                          |
| Verified repository base | `df7561e1acb37fc4549e746b0044e698f77855f1`                                                                                                                    |
| Last verified            | `2026-09-15`                                                                                                                                                  |

Every place the mockups had to choose something `screens.md` did not settle,
with what was drawn and what it would take to change it. Nothing here is a
suggestion buried in a mockup: each item is accepted, settled or still open in
this one place, and the canvas follows this document.

**Tags.** `gap` — the brief is silent and the mockup chose. `system` — the
product's own components decided it. `clash` — two sources disagreed.
`settled` — decided with the owner on 2026-09-15 and already folded into
`screens.md` or `requirements.md`.

## Settled on 2026-09-15

| #   | Item                                                                                                                                                                                               | Where                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| S1  | **§D is an email thread, not chat bubbles.** Full-width messages on hairlines: avatar, sender and address, date right, `to {name} · Step n of m`, then the words. Subject and message count above. | `screens.md` §D        |
| S2  | **Earlier steps collapse to one line** (sender, snippet, date) in a thread of more than two messages; the newest step and the reply stay open.                                                     | `screens.md` §D        |
| S3  | **A row is two lines and the state badge sits in front of the snippet**, never on a third line of its own.                                                                                         | `screens.md` §B        |
| S4  | **No per-row channel pill** while email is the only channel; the channel is stated once in the thread header.                                                                                      | `screens.md` §B, §C    |
| S5  | **TS6: a reopened thread comes back unread** and counts toward the sidebar badge, per T21. The earlier "read weight" contradicted it.                                                              | `screens.md` §B        |
| S6  | **TS34: the pending label lives where the press resolves** — the confirming dialog for Submit, Decline and Not interested; the composer for Reply.                                                 | `screens.md` §F        |
| S7  | **The §C conflict string named a Member "Priya"**, which is also a sample candidate's name; now "Omar".                                                                                            | `screens.md` §C        |
| S8  | **The workspace fills the page** under the tab bar rather than floating as a rounded card, and the list is 23rem rather than 18rem.                                                                | `screens.md` §1        |
| S9  | **A Triage outcome shows on the Outreach Members row as a detail line**, not a new status: `Replied` keeps the badge, the line reads `Submitted 4 Sep · awaiting client delivery.`                 | T29, `requirements.md` |
| S10 | **Only Not interested changes a Members status**, through the existing suppression command.                                                                                                        | T30, `requirements.md` |
| S11 | **The pipeline stage does not move on Submit.** T4 stands: "Submitted" keeps meaning the client has seen it.                                                                                       | T4, unchanged          |
| S12 | **The app shell stays as it is.** Changing the dark left navigation for Triage alone would make this the only page that differs; any change there is its own piece of work.                        | none                   |

## Consistency with the shipped app

| #   | Choice                                                                                                                                                                               | Tag      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| C1  | **Regenerate is the Sequence card's `Redraft all` control** — `Button size="sm" variant="outline"` with the sparkles icon — and **Write it myself** is the outline button beside it. | `system` |
| C2  | **A failed draft is a warning `Alert`** holding Try again and Write it myself, as the Sequence card holds its failure actions.                                                       | `system` |
| C3  | **Empty states use the `Empty` primitive**: dashed border, icon tile, title, description, outline action.                                                                            | `system` |
| C4  | **Banner actions are small outline buttons** inside the alert body, not link text.                                                                                                   | `system` |
| C5  | **Statuses are `Badge` variants** with a muted caption beneath where one is needed, as `members-status.tsx` renders a member's status.                                               | `system` |
| C6  | **Tabs use the Roles-home underline** (`TabsList variant="line"`, foreground underline), not the Role header's primary underline.                                                    | `system` |
| C7  | **The page frame is `PageHeader` plus a bordered tab band**, as `/roles` renders it.                                                                                                 | `system` |
| C8  | **Not interested uses the shipped `destructive` button** (tinted fill), because no destructive-outline variant exists; it keeps an extra gap so it is never Decline's twin.          | `system` |
| C9  | **Group headers use `type-table-heading`**, the only uppercase role in the typography contract.                                                                                      | `system` |
| C10 | **The sidebar badge is a primary-filled pill**, which is a small addition to `SidebarMenuBadge` (shipped, it is text-only).                                                          | `gap`    |

## Coverage

| #   | Item                                                                                                                                                                                                   | Tag     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| V1  | **TS10 is two artboards**: the three closed rows it names live in two different tabs, and one list only shows one tab.                                                                                 | `gap`   |
| V2  | **§N is one unnumbered artboard** holding all four surfaces, plus a second showing the Members row after each decision. The brief numbers none of them.                                                | `gap`   |
| V3  | **The after-linking confirmation got its own artboard** (`U4`); §K describes it in prose but numbers only TS45–TS47.                                                                                   | `gap`   |
| V4  | **TS11 shows twelve rows and no Show more**, which appears only past fifty.                                                                                                                            | `gap`   |
| V5  | **TS22 draws one of its seven reasons** ("it timed out"); the seven differ only in the clause after the colon.                                                                                         | `gap`   |
| V6  | **TS14 draws the awaiting-content reason**, not the conflict one, which TS33 already covers in the action row.                                                                                         | `gap`   |
| V7  | **TS49 draws the Interested tab only**; the other three tabs' empty copy is specified but undrawn.                                                                                                     | `gap`   |
| V8  | **Seven flow pages, 48 steps, in nobody's numbering.** Now named `C1–C6`, `L1–L6`, `R1–R11`, `S1–S10`, `D1–D5`, `N1–N6`, `U1–U6` in `screens.md` § Flow states.                                        | `gap`   |
| V9  | **Open menus are drawn as their own steps** (scope switch, Company combobox, label select, overflow). The combobox's per-Role counts were dropped 2026-09-16: names only, as `screens.md` §A now says. | `gap`   |
| V10 | **Every artboard is a complete screen.** An earlier pass faded the regions a state did not change, per "draw the affected region only"; that is gone.                                                  | `clash` |

## Sample data the brief does not give

| #   | Invented                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Nimbus Health's sender: **Maya Lin · maya@nimbushealthtalent.com**, signing Head of Talent @ Nimbus Health.                           |
| P2  | Warp's Founding AE sends from a second domain, **sarah@warphiring.com**, because a Role owns one sending domain.                      |
| P3  | Amira's other address: **amira.haddad.home@gmail.com**.                                                                               |
| P4  | **Noah Brandt**, a declined closed row for TS10; TS35 uses Marcus as he stood before he wrote again.                                  |
| P5  | Ten more names for TS11's twelve-row group.                                                                                           |
| P6  | Two link-search results, **Jay Patel** and **Anjali Patel**; the brief names Jay in the confirm dialog only.                          |
| P7  | A third Role, **Northwind · Support Lead**, with two candidates, so "All roles" shows a Role the signed-in CPL does not own.          |
| P8  | Every message body, obeying the same grounding rules as campaign copy: no compensation figure, no invented link, no claim to know.    |
| P9  | The assistant's rationale for Lena's Not interested label.                                                                            |
| P10 | The submit note and the reply draft.                                                                                                  |
| P11 | The Decline dialog's filled state (which two chips, the free text, the character count) and the outcome lines on `D5`, `N4` and `U6`. |

## Copy the brief does not give

| #   | Where                                           | Drawn                                                                        |
| --- | ----------------------------------------------- | ---------------------------------------------------------------------------- |
| W1  | Submit disabled while drafting (TS39)           | "… Submit turns on when the note is ready."                                  |
| W2  | All four actions on an unknown state (TS56)     | "Decisions are off until this thread's state is known."                      |
| W3  | The Not-a-candidate dialog's title (TS47)       | "Not a candidate", repeating the button, with no description.                |
| W4  | Closed footers for Submitted and Not interested | Built to the pattern of the Declined line the brief spells out.              |
| W5  | The 390-wide Submit sheet's header and footer   | The dialog's title and description, a close control, two full-width buttons. |

All five were accepted by the owner on 2026-09-16 and are folded into
`screens.md` as verbatim strings (§F, §I, §K and §M); they land in
`apps/web/messages/en.json` when the slice is built.

## Still open — accepted as drawn by the owner on 2026-09-16

O1–O4 below were accepted as drawn; none is a change request. W1–W5 above
were accepted as the catalogue copy for the states they name.

| #   | Question                                                                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | **768 is treated as narrow, inclusive.** The mockups stack at exactly 768 because a two-pane layout there leaves the thread about 290px wide. Settled 2026-09-16: `screens.md` now reads "at 768px and below". |
| O2  | **Three steps and a reply two days later.** TS15 asks for three outbound steps before a 4 Sep reply while fixing step 1 to 2 Sep, which forces a days 0/1/2 cadence.                                           |
| O3  | **Undrawn**: the "Same address" row pill, the "client review is off for this Role" line in the Submit composer, and §D's thread-identity conflict line. Each is one artboard.                                  |
| O4  | **At 200% text a 1440 screen renders the stacked layout**, because the product's breakpoints are in rem. Drawn honestly; changing it would mean px breakpoints across the app.                                 |

Verified read-only against `origin/main` at `df7561e1` on 15 September 2026. No
code was written, no test, server or migration was run, and the parallel
sending QA worktree was not touched.
