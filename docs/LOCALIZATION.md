# Interface copy (English only)

Provena OS uses `next-intl` as its message-catalogue and ICU-formatting layer. English is the only supported runtime language. The sole catalogue is `apps/web/messages/en.json`; the product has no language switcher, translated catalogue, or locale-selection cookie.

## Copy contract

All user-facing text must come from the English message catalogue. This includes visible copy, accessibility text, document titles and metadata, loading/not-found/error states, and any notification, Slack, or email copy produced by the application. Dynamic values belong in ICU message arguments rather than concatenated strings.

Machine identifiers are not interface copy: routes, IDs, enum and API values, CSS classes, and custom-property names remain stable. Developer-only technical token names and test fixtures may also remain literal; labels that people read on development pages are still catalogue-backed.

Runtime JSX is checked by ESLint for raw visible and text-prop literals. Catalogue tests require the configured catalogue set to match the supported locale list exactly and validate non-empty messages plus ICU arguments and controls. The generic contract validator remains capable of comparing catalogues, but only `en` is configured at runtime. Tests, API routes, and test utilities are excluded from the JSX lint rule, but any user-facing copy they emit remains subject to this contract.

## Structure and loading

- `apps/web/messages/en.json` defines all message namespaces, keys, and the TypeScript message shape.
- `apps/web/src/i18n/config.ts` fixes the supported locale to `en`, the text direction to `ltr`, and the application time zone to UTC.
- `apps/web/src/i18n/messages.ts` statically loads only the English catalogue. `request.ts` always supplies that catalogue and the shared formats to `next-intl`.
- `apps/web/src/global.ts` types `next-intl` from the English catalogue, configured formats, and single supported locale.
- `apps/web/src/i18n/global-error-copy.ts` reads fatal-error copy directly from the English catalogue because `global-error.tsx` must work without the normal provider tree.

## Runtime language behavior

Every request resolves to English. The root layout renders `lang="en"` and `dir="ltr"` through the typed configuration.

The app does not use locale-prefixed routes, `Accept-Language` detection, a `NEXT_LOCALE` cookie, or a client-side locale action. Language is not a user preference in V1.

The small locale guard helpers still fail closed to `en` when given an unsupported internal value. They do not read browser or request preference state.

## Changing the language policy

Do not add translated catalogues, language controls, locale cookies, or locale-prefixed routes without a new product decision. If multilingual support is approved later, update the complete request, catalogue, fatal-error, routing, accessibility, and test contracts together rather than adding an unregistered JSON file.
