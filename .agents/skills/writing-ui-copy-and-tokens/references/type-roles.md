# Registered type roles

Source of truth: `apps/web/src/app/globals.css`. Each role is a `--text-<role>` size, a `--text-<role>--line-height` pair in `@theme inline`, and an `@utility type-<role>` block that sets `font-size` and `line-height` from them.

The file has one comment about the roles. It explains the prefix: semantic type utilities use `type-` "so class merging never mistakes their font-size role for a `text-*` colour utility". So write `type-body`, never `text-body`.

No test reads these roles from CSS. The development design system page and `apps/web/e2e/design-system.dev.spec.ts` are the only checks on rendered sizes. The "Use" column below is taken from where the repo uses each role and from the sample copy in `DesignSystem.typography` in `apps/web/messages/en.json`. The file itself has no per-role comments.

## Roles

| Role                 | Size (rem / px) | Line height | Use, with a repo example                                                                                                                    |
| -------------------- | --------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `type-display-title` | 1.875 / 30      | 1.2         | Full-page state headline. `apps/web/src/components/page-state.tsx`. Paired with `font-display font-normal tracking-display-title`.          |
| `type-brand-title`   | 1.25 / 20       | 1.3         | Product wordmark text. Sample is "Provena OS". The sidebar brand and the public connect pages, with `font-display font-normal`.             |
| `type-overlay-title` | 1 / 16          | 1.3         | Dialog and sheet titles. `apps/web/src/components/ui/dialog.tsx`, `apps/web/src/components/ui/sheet.tsx`.                                   |
| `type-page-title`    | 1.5 / 24        | 1.2         | The one `h1` of a screen. `apps/web/src/components/product/page-header.tsx`. Paired with `font-display font-normal tracking-page-title`.    |
| `type-section-title` | 0.875 / 14      | 1.4         | Section and fieldset headings. `apps/web/src/components/ui/field.tsx` (legend variant).                                                     |
| `type-body`          | 0.8125 / 13     | 1.45        | Default running text. Set on `body` in `globals.css`. Also alerts, tabs, empty states.                                                      |
| `type-control`       | 0.78125 / 12.5  | 1.45        | Text inside buttons, inputs and selects. `apps/web/src/components/ui/button.tsx`.                                                           |
| `type-card-title`    | 0.78125 / 12.5  | 1.4         | Titles inside cards, alerts and empty states. `apps/web/src/components/ui/card.tsx`.                                                        |
| `type-label`         | 0.71875 / 11.5  | 1.45        | Form labels and menu labels. `apps/web/src/components/ui/label.tsx`.                                                                        |
| `type-caption`       | 0.6875 / 11     | 1.45        | Supporting metadata, timestamps, badges. `apps/web/src/components/ui/badge.tsx`.                                                            |
| `type-table-heading` | 0.65625 / 10.5  | 1.45        | Column headers. `apps/web/src/components/ui/table.tsx`. Paired with `font-semibold tracking-table-heading uppercase text-muted-foreground`. |

Tracking tokens registered alongside: `--tracking-page-title` (-0.015em), `--tracking-display-title` (-0.025em), `--tracking-table-heading` (0.06em). Use them as `tracking-page-title`, `tracking-display-title`, `tracking-table-heading`.

## Compatibility sizes

`globals.css` also registers `--text-sm` (0.8125rem, line height 1.45) and `--text-xs` (0.71875rem, line height 1.45). These equal the body and label sizes. `AGENTS.md` names them as the allowed compatibility sizes, and shadcn code still uses `text-sm` and `text-xs`. In new product code prefer the named role, because it says what the text is.

Sizes that are not registered, such as `text-base`, `text-lg`, `text-2xl` and `text-4xl`, come from Tailwind defaults. Do not add more of them. See the note at the end of this file.

## Weight and font

Text uses Figtree (`font-sans`). `font-display` is Fraunces, the landing page's headline serif, and carries its `SOFT` and `WONK` settings. Use it at regular weight (`font-normal`) on the page, display, hero and brand titles only. `font-heading` maps to the sans family (`--font-heading: var(--font-sans)`) and stays on the small titles: overlay, section, card and alert titles, with `font-semibold`. Roles set size and line height only, so pair each with its family and weight as the table shows.

## Adding a role

Follow procedure B in `SKILL.md`. Mirror an existing block exactly:

```css
--text-<role>: 0.8125rem;
--text-<role>--line-height: 1.45;
```

```css
@utility type-<role> {
  font-size: var(--text-<role>);
  line-height: var(--text-<role>--line-height);
}
```

Then add the specimen to `apps/web/src/app/dev/design-system/page.tsx` with `data-typography="<role>"`, the two catalog keys `DesignSystem.typography.<role>` and `<role>Sample`, and a `toHaveCSS("font-size", ...)` assertion in `apps/web/e2e/design-system.dev.spec.ts`.

## Observed drift

Existing code uses unregistered sizes in a few places: `text-base` in `apps/web/src/components/ui/input.tsx`, `apps/web/src/components/ui/textarea.tsx` and `apps/web/src/components/ui/number-field.tsx`; `text-lg` in `apps/web/src/features/roles/components/role-overview-screen.tsx`; `text-2xl` and `text-4xl` in `apps/web/src/app/dev/design-system/page.tsx`. Nothing in lint or tests rejects them. Do not copy them into new code.
