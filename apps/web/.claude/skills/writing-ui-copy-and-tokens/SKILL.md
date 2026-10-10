---
name: writing-ui-copy-and-tokens
description: Applies the apps/web conventions for user-visible UI: catalog copy, registered type roles, semantic colour tokens, composed shadcn primitives, and accessibility states. Use when changing copy, labels, aria attributes, colour, typography, spacing, icons, dark mode, or components in apps/web, or when the copy lint, catalog-usage, or colour-policy tests fail.
user-invocable: false
paths: ["apps/web/src/**/*.tsx", "apps/web/src/app/globals.css", "apps/web/messages/**", "apps/web/src/design-system/**"]
---

# Writing UI copy and tokens

Scope: user-visible UI in `apps/web`. `AGENTS.md` wins on any conflict. Before editing a file under `apps/web/src/app/`, read the matching guide in `apps/web/node_modules/next/dist/docs/` (`apps/web/AGENTS.md`). Handing off a new action or page: use `adding-a-web-action-or-page`. Playwright specs: use `writing-browser-tests`.

## Rules that are never broken

1. **Copy comes from the catalog.** Every user-visible string, and every `aria-label`, `alt`, `title`, `placeholder` and screen-reader-only text, lives in `apps/web/messages/en.json` and is read with `useTranslations("Product.<Area>")` or `await getTranslations(...)`. No literal text in JSX or in text-like props, no template strings or `+` joins. `apps/web/eslint.config.mjs` enforces this (`react/jsx-no-literals` plus esquery selectors).
2. **Type uses registered roles.** Use the `type-*` utilities from `apps/web/src/app/globals.css`, plus the registered `text-sm` and `text-xs` sizes. No arbitrary sizes such as `text-[13px]`, and no new size classes. Add a role instead (procedure B).
3. **Colour is semantic.** Use utilities backed by registered tokens (`bg-card`, `text-muted-foreground`, `border-border`). No palette utilities (`bg-red-500`, `text-white`), no arbitrary colours, no inline colour styles, no raw hex. `apps/web/src/test/policies/colour-policy.test.ts` scans CSS, TSX and SVG for this.
4. **Compose, do not fork.** Build from `apps/web/src/components/ui/` and `apps/web/src/components/product/`. Never copy a primitive into a feature folder. Primitives hold no copy; they take labels as props.
5. **Accessibility and states are part of the change.** Keyboard operation, visible focus, labels, landmarks, contrast, narrow screens, reduced motion, and loading, empty and error states. Never carry meaning by colour alone. Read `references/accessibility-checklist.md` when adding or changing any component.

## Procedure

Start with `git status` and read the nearest component and its `*.test.tsx`.

### A. Add or change copy

Read `references/copy-catalog.md` when choosing a key, writing ICU, or testing copy.

1. Pick the namespace. Screen copy goes under `Product.<Area>` in `apps/web/messages/en.json`. Words shared across screens go under `Product.Common`. Keys are camelCase and have no dots.
2. Add the key to `en.json` once. Fails if skipped: `pnpm --filter @provena/web typecheck` (typed keys), and `apps/web/src/i18n/catalog-usage.test.ts` "writes every message key once" for a duplicate.
3. Read it with the scope as a double-quoted literal, `useTranslations("Product.Companies")`, and call keys as `t("empty.title")`. The usage test finds scopes and keys by reading double-quoted literals and template keys, so other forms can make a live key look dead.
4. Pass data as ICU arguments (`{count, number}`, `plural`, `select`) or `t.rich` tags. Do not join strings. Fails if skipped: lint (`react/jsx-no-literals`, `no-restricted-syntax`), proven by `apps/web/src/test/policies/localized-copy-policy.test.ts`.
5. Remove keys you stop using. Fails if skipped: `apps/web/src/i18n/catalog-usage.test.ts` "renders every message somewhere in the app".
6. Assert copy in tests through `englishMessages` (see `references/component-test-template.md`). `apps/web/src/i18n/catalogs.test.ts` fails on empty values, bad ICU, or dotted key segments.

### B. Add a type role

Read `references/type-roles.md` first. Reuse a role when one fits.

1. In `apps/web/src/app/globals.css`, add `--text-<role>` and `--text-<role>--line-height` to `@theme inline`, and a `tracking` token only if the role needs one.
2. Add an `@utility type-<role>` block that mirrors the existing ones. Name the role by purpose, not by size.
3. Apply `type-<role>` in components. Set weight and tracking with separate utilities.
4. Show it on the development design system page: a specimen in `apps/web/src/app/dev/design-system/page.tsx`, `DesignSystem.typography.<role>` and `<role>Sample` in `en.json`, and a size assertion in `apps/web/e2e/design-system.dev.spec.ts`.
   Fails if skipped: no unit test guards the CSS, so review catches a missing specimen. Catalog keys with no page use fail `apps/web/src/i18n/catalog-usage.test.ts`. The e2e spec fails if rendered sizes differ.

### C. Add a colour token

Read `references/colour-tokens.md` first. Reuse `success`, `warning`, `info`, `destructive` and the surfaces before adding one.

1. In `globals.css`, define `--<name>` once in `:root` and once in `.dark`, each a single colour value. Add its `-foreground` partner when text sits on it.
2. Map it in `@theme inline` as `--color-<name>: var(--<name>);`, exactly that shape.
3. Add a specimen to the right section of `apps/web/src/design-system/colour-registry.ts`: a literal `className`, a `labelKey`, and every token the class uses.
4. Add the label at `DesignSystem.colors.<key>` in `en.json`.
5. Use only the generated utility (`bg-<name>`) in components.
   Fails if any step is skipped: `apps/web/src/test/policies/colour-policy.test.ts` "keeps the repository in exact semantic-colour compliance" (issue codes such as `colour-token-missing`, `colour-token-extra`, `theme-mapping-invalid`), `typecheck` for a missing label, and `catalog-usage.test.ts` for an unused label.
6. Check contrast in both themes. `apps/web/e2e/design-system.dev.spec.ts` asserts 4.5:1 only for the primary button.

### D. Add a component

1. Look in `apps/web/src/components/ui/`, `apps/web/src/components/product/`, and the feature's own `components/` folder before writing markup.
2. Put it where it is used: shared primitive in `ui`, product-wide piece in `product`, otherwise `apps/web/src/features/<area>/components/`.
3. Variants use `cva` and `cn` with static class maps. Built class names such as `bg-${tone}` fail the colour policy.
4. Icons come from `lucide-react` with the `*Icon` names, for example `CircleAlertIcon` in `apps/web/src/features/triage/components/triage-unavailable-screen.tsx`. Do not set a size on an icon inside a primitive that sizes it.
5. Cover loading, empty and error states with `Skeleton`, `Empty`, `Alert` or `PageState`.
6. Write `<name>.test.tsx` beside it with `renderWithIntl` from `apps/web/src/test/render-with-intl.tsx`. Start from `references/component-test-template.md`.
7. Open `/dev/design-system` (`pnpm dev:web`, then `http://127.0.0.1:3000/dev/design-system`) after a token or type change. It needs a signed-in Member and the local stack, so do not start it unless asked.

## Finish

Run these from the repository root:

```bash
pnpm --filter @provena/web test
pnpm --filter @provena/web lint
```

Narrow a run by adding a path, for example `pnpm --filter @provena/web test src/i18n` (relative to `apps/web`). Also run `pnpm --filter @provena/web typecheck`. Before handoff, `AGENTS.md` requires `pnpm check`, and `pnpm test:e2e` for user-visible behaviour. Use `validating-a-change` for the full gate.
