# Localization

Provena OS uses `next-intl`. English (`apps/web/messages/en.json`) is the reference catalogue; English and Spanish are currently supported.

## Copy contract

All user-facing text must come from a locale catalogue. This includes visible copy, accessibility text, document titles and metadata, loading/not-found/error states, and any notification, Slack, or email copy produced by the application. Dynamic values belong in ICU message arguments rather than concatenated strings.

Machine identifiers are not translated: routes, IDs, enum and API values, CSS classes, and custom-property names remain stable. Developer-only technical token names and test fixtures may also remain literal; labels that people read on development pages are still catalogue-backed.

Runtime JSX is checked by ESLint for raw visible and text-prop literals. Catalogue tests require every configured locale to contain the same non-empty keys as English with compatible ICU arguments, controls, and locale-valid plural categories. Tests, API routes, and test utilities are excluded from the JSX lint rule, but any user-facing copy they emit remains subject to this contract.

## Structure and loading

- `apps/web/messages/en.json` defines the message namespaces, keys, and TypeScript shape. Other locale files mirror it.
- `apps/web/src/i18n/config.ts` owns supported locale codes, the default locale, text direction, cookie settings, and time zone.
- `apps/web/src/i18n/messages.ts` statically maps each locale to its catalogue. `request.ts` resolves the request locale and supplies its messages and formats to `next-intl`.
- `apps/web/src/global.ts` types `next-intl` from the English catalogue, configured formats, and supported locales.
- `apps/web/src/i18n/global-error-copy.ts` maps the fatal-error copy directly because `global-error.tsx` must work without the normal provider tree.

## Locale resolution

A supported locale supplied to `next-intl` for the request takes precedence. Otherwise, the server reads the `NEXT_LOCALE` cookie and falls back to English when the value is missing or unsupported. The root layout applies the resolved `lang` and `dir` attributes.

The current app does not use locale-prefixed routes or `Accept-Language` detection; persisted selection is explicit.

The locale switcher validates the selection before writing `NEXT_LOCALE`. The cookie applies to the whole site, lasts one year, uses `SameSite=Lax`, and is secure in production. It remains readable by the browser so the fatal-error fallback can resolve a valid cookie; that fallback then tries the document language and finally English.

## Adding a locale

1. Copy `apps/web/messages/en.json` to a file named for the locale and translate message values without changing keys, ICU argument names, or control structure.
2. Add the locale and its text direction in `config.ts`.
3. Register its static import in `messages.ts` and its fatal-error copy in `global-error-copy.ts`.
4. Add the locale's switcher label under `LocaleSwitcher.options` in every catalogue.
5. Run the checks. Catalogue discovery must exactly match the configured locales, and the catalogue contract must pass.
