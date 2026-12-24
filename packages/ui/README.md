# @localnetwork/ui

The design system every localnetwork site is built on: the theme, the fonts, the light and dark mode switch, the mark and the components (buttons, cards, fields, tags, the site header, the sidebar layout and the rest). The tokens themselves stay in [`packages/tokens`](../tokens/), which locallibrary and localtoolbox read too, and `src/theme.css` builds on them.

A site adds the package from its own folder (`pnpm add @localnetwork/ui@workspace:*`), then imports the theme once in its stylesheet, after Tailwind:

```css
@import 'tailwindcss';
@import '@localnetwork/ui/theme.css';
```

and each component or module by its file:

```svelte
<script lang="ts">
	import Button from '@localnetwork/ui/Button.svelte';
</script>
```

The theme's `@source` has Tailwind generate the classes these components use, so a site needs no `@source` of its own for them.

The package has no tests or stories of its own. The website's are its tests: the stories and tests in [`apps/web/src/lib/ui/`](../../apps/web/src/lib/ui/) draw every component, and the website's screenshot tests check how they look ([Design system: Screenshots](../../apps/web/docs/design-system.md#screenshots)). `pnpm lint` in `apps/web` fails on a component here that no story imports.

From this folder, `pnpm verify` checks the formatting, the lint and the types.
