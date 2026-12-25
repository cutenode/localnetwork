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

## The network frame

Every site in localnetwork shares one frame: `SiteHeader.svelte`, with the site's name and mark and a switcher to the other sites, and `SiteFooter.svelte`. A site sets only its name, its address, a line on what it's for, its place in the switcher, its mark (the network's five bars in three lengths, at heights of its own) and its accent in each color mode (dark, light and green). Each length of a mark is drawn in one site's accent, its tall bars in its own, so every mark carries the network's colors: a site's `logo` names the site for each length, and `markColors(site, sites)` gives `Mark` those colors, which follow the mode as the accent does. localparty has no color of its own, and takes locallibrary's in Dark, localtoolkit's in Light and prty.dev's in Green. Each site is one file in [`src/sites/`](./src/sites/), and `sites.ts` collects them, so a new site is a new file. The frame's components import only `site.ts`, never `sites.ts`, so a page that draws no switcher loads none of the sites. An element with `data-site` and `style={siteStyle(site)}` takes that site's accent in the current mode: on a site, that's the page's root. Until the sites have hosts of their own, the website's layout passes no `sites`, so it draws no switcher.

The website's `Primitives/Network frame` stories draw each site's frame, every site one above the other, and the proposed marks and accents side by side.

## Tests

The package has no tests or stories of its own. The website's are its tests: the stories and tests in [`apps/web/src/lib/ui/`](../../apps/web/src/lib/ui/) draw every component, and the website's screenshot tests check how they look ([Design system: Screenshots](../../apps/web/docs/design-system.md#screenshots)). `pnpm lint` in `apps/web` fails on a component here that no story imports.

From this folder, `pnpm verify` checks the formatting, the lint and the types.
