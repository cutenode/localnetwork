# Translation

The site is in English and ready for a second language ([ADR 0019](../../../docs/adr/0019-english-stays-unprefixed-and-records-carry-their-language.md)). So far only the root layout's footer and skip link come from the message catalog.

Messages live in `messages/en.json`. A component shows one by calling it:

```svelte
<script>
	import { m } from '#lib/paraglide/messages.js';
</script>

{m.footer_privacy()}
```

[Paraglide JS](https://paraglidejs.com) compiles the catalogs (`project.inlang/`) into `src/lib/paraglide/`, which git ignores. That happens in the dev server, builds and tests, and in `pnpm check` and `pnpm install`. The dates and numbers `src/lib/format.ts` writes follow the same locale.

## Adding a string

1. Put it in `messages/en.json`.
2. Run `node scripts/pseudo-locale.ts` to regenerate `messages/en-XA.json`.
3. Call `m.<key>()`.

Three checks back this up:

- A test fails while en-XA is out of date.
- `pnpm i18n:check` fails on a message a locale lacks or a variable it gets wrong.
- ast-grep's `no-raw-text` rule fails on words written into the markup of a component that has moved to the catalog. Add a component to that rule's `files` once its text has moved.

## The pseudo-locale

To see it, run `document.cookie = 'ln_locale=en-XA; path=/'` in the browser's console and reload. `ln_locale=en` goes back.

en-XA accents every letter, makes each line about a third longer and brackets each message. Plain English on the page is text that hasn't moved to the catalog. A clipped or missing bracket is a layout that can't stretch or a message cut short.

## Tests

Tests run in en-US and UTC whatever the machine's settings. `vite.config.ts` pins Vitest's, and `playwright.config.ts` pins the end-to-end tests'.
