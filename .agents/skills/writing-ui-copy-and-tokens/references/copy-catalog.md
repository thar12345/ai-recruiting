# Copy catalog

## Contents

- Structure and naming
- Reading copy in components
- ICU patterns in use
- Accessibility copy
- The tests that guard the catalog
- Testing copy
- What lint does not cover

## Structure and naming

All copy is in `apps/web/messages/en.json`. `en` is the only locale: `apps/web/src/i18n/config.ts` sets `locales = ["en"]`, and `apps/web/src/i18n/catalogs.test.ts` requires one JSON file per configured locale.

Top-level namespaces:

| Namespace      | Holds                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------- |
| `App`          | Application `name` and `description`.                                                        |
| `AppState`     | `loading`, `error`, `globalError`, `notFound` (`apps/web/src/app/loading.tsx`, `error.tsx`). |
| `Product`      | All product screens, one child per area (below).                                             |
| `DesignSystem` | The development design system page: `colors`, `typography`, `controls`, `sections`.          |

Children of `Product`: `Common`, `Shell`, `Auth`, `Roles`, `Role`, `rejection`, `Companies`, `Company`, `Settings`, `Outreach`, `Triage`, `Tasks`. Check the file for the current list before adding an area.

Naming rules the tests enforce or the catalog follows:

- A key segment cannot be empty, contain a dot, or be `__proto__`, `constructor` or `prototype` (`apps/web/src/i18n/catalog-contract.ts`).
- Namespaces cannot be empty and every leaf must be a non-blank string.
- Keys are camelCase and nest by screen then part. A typical screen has `title`, `description`, then groups such as `empty.title`, `empty.description`, `unavailable.title`, `table.columns.company` (see `Product.Companies`).
- Words used on many screens go in `Product.Common` (`cancel`, `close`, `edit`, `remove`). Dialogs read it as a second translator: `const common = useTranslations("Product.Common")`.
- Name a key for its role in the screen, not for its words. `retry` survives a copy change; `tryAgain` does not.

`AppState.globalError` is read directly as a typed object by `apps/web/src/i18n/global-error-copy.ts`, because `apps/web/src/app/global-error.tsx` renders without the provider tree. `catalog-usage.test.ts` exempts that namespace.

## Reading copy in components

- Client components and synchronous server components: `const t = useTranslations("Product.Companies");`
- Async server components and pages: `const t = await getTranslations("Product.Auth");` (`apps/web/src/app/(auth)/login/page.tsx`).
- A deeper scope is allowed: `useTranslations("Product.Company.brain")`.
- Keys are typed. `apps/web/src/global.ts` declares `Messages` as the shape of `en.json`, so an unknown key fails `pnpm --filter @provena/web typecheck`.
- Primitives in `apps/web/src/components/ui/` read no catalog. They take text as props (`SidebarTrigger` takes `label`). The feature component passes `t(...)` in.

Write the scope and the key as double-quoted string literals. A key may be a template with an interpolated segment, such as ``t(`sections.${name}`)``; the usage test then accepts every key under `sections.`. A key held in a variable is matched against every string literal in the app, so keep a lookup table of literal keys in source.

## ICU patterns in use

Real shapes from the catalog:

| Pattern                 | Example key and shape                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Plain argument          | `Product.Company.brain.sources.label`: `"Sources for {section}"`                                                                     |
| Number                  | `Product.Shell.triageUnread`: `"Triage, {count, number} unread"`                                                                     |
| Plural with `=0`        | `Product.Roles.table.health.pendingCount`: `{count, plural, =0 {None pending} one {# pending} other {# pending}}`                    |
| Plural, singular/plural | `Product.Company.suppression.count`: `{count, plural, =0 {No one suppressed} one {# person suppressed} other {# people suppressed}}` |
| Select on a flag        | `Product.Role.sourcing.run.scanRunning`: `{hasPool, select, true { of {poolTotalCount, number}} other {}}`                           |
| Rich tags               | `Product.Role.sourcing.activation.otherThreadApproved`: `<chat>“{title}”</chat>` rendered by `t.rich` with a `chat` function         |

Rules:

- Always include `other` in `plural` and `select`. Use `#` for the number inside a plural branch.
- Use `{count, number}` rather than a pre-formatted string so the locale decides the separators. Named formats live in `apps/web/src/i18n/formats.ts` (`shortDate`, `dayMonth`, `dayMonthTime`, `shortDateTime`, `monthYear`, `integer`, `percent`).
- Dates passed as text come from `useFormatter()`, for example `format.dateTime(value, { dateStyle: "medium", timeStyle: "short" })` in `apps/web/src/features/company-brain/company-brain-panel.tsx`, and are handed to the message as an argument.
- For markup inside a sentence, use `t.rich("key", { tag: (chunks) => <Link>{chunks}</Link>, title })` as in `apps/web/src/features/roles/components/sourcing/sourcing-action-footer.tsx`. Do not split a sentence into fragments.
- Do not build a sentence from several keys joined in code. Word order differs between languages. Give the whole sentence one key with arguments.
- Arguments carry data (names, counts, titles), never sentences that need translating, unless that sentence is itself a `t(...)` result as in `sources.label`.

## Accessibility copy

`AGENTS.md` says accessibility copy comes from the catalog. The lint rule treats these props as text: `alt`, `aria-description`, `aria-label`, `aria-placeholder`, `aria-roledescription`, `aria-valuetext`, `caption`, `children`, `copy`, `description`, `emptyMessage`, `errorMessage`, `eyebrow`, `heading`, `helperText`, `hint`, `label`, `legend`, `message`, `placeholder`, `subheading`, `subtitle`, `summary`, `successMessage`, `text`, `title`, `tooltip`, and any prop ending in `Caption`, `Description`, `Heading`, `Hint`, `Label`, `Message`, `Placeholder`, `Subheading`, `Text`, `Title` or `Tooltip`. Name your own props to match when they carry copy, so lint covers them.

Patterns in the repo:

- Landmark and control names: `<nav aria-label={t("navigationLabel")}>` and the account menu label in `apps/web/src/components/product/app-shell.tsx`.
- Counts in a name: `tasksOpen` and `triageUnread` in `Product.Shell` give a link a spoken count while the visual badge is `aria-hidden`.
- Screen-reader-only text: `<span className="sr-only">{t("loading")}</span>` in `apps/web/src/app/loading.tsx`.
- Names with data: `aria-label={t("sources.label", { section })}`.

## The tests that guard the catalog

| Test file                                                  | Case                                                         | Fails when                                                                                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/i18n/catalog-usage.test.ts`                  | "writes every message key once"                              | The same key appears twice in one object. It scans the file as text, since `JSON.parse` hides it.                                                                                        |
| `apps/web/src/i18n/catalog-usage.test.ts`                  | "renders every message somewhere in the app"                 | A leaf has no `t("...")`, `t.rich`, `t.raw`, `t.markup` or `t.has` call in non-test source under its scope. A dead key fails.                                                            |
| `apps/web/src/i18n/catalogs.test.ts`                       | "keeps every configured catalog complete and ICU-compatible" | A key is missing or extra between locales, a value is empty or not a string, ICU does not parse, or arguments, plural categories, select options or rich tags differ from the reference. |
| `apps/web/src/test/policies/localized-copy-policy.test.ts` | "catalog-backed UI copy policy"                              | Proves the ESLint rules reject literal JSX text, text props, concatenation and template strings. It runs ESLint on fixtures.                                                             |

The usage test ignores `*.test.ts(x)` and `src/test/`. Copy that only a test reaches still counts as dead.

## Testing copy

Assert against the catalog, not against retyped strings, so a copy edit does not break the test.

```tsx
import englishMessages from "../../../../messages/en.json";
// ...
name: englishMessages.Product.Triage.title,
```

`apps/web/src/test/render-with-intl.tsx` wraps the component in a provider loaded with `en.json`, the app formats, UTC, and an `onError` that throws, so a missing message fails the test. Pass `messages` to swap in a catalog whose strings are markers. `apps/web/src/app/app-states.test.tsx` does this to prove the component reads the active catalog and not constants. See `references/component-test-template.md`.

## What lint does not cover

The copy rules apply to `src/**/*.{ts,tsx}` except tests, `src/test/**` and `src/app/api/**` (`apps/web/eslint.config.mjs`). Route handlers can return literal strings, but anything shown to a person should still come from the catalog. Dynamic values that are data, such as `{member.displayName}`, are fine in JSX. Machine-facing props (`className`, `href`, `id`, `role`, `type`, `value`, `data-*`) take literals.
