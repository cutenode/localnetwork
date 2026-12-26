<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, userEvent, within } from 'storybook/test';
	import { siteNav } from '#lib/nav.ts';
	import { green, light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import SiteFooter from '@localnetwork/ui/SiteFooter.svelte';
	import SiteHeader from '@localnetwork/ui/SiteHeader.svelte';
	import Mark from '@localnetwork/ui/Mark.svelte';
	import { markColors, siteStyle, type Site } from '@localnetwork/ui/site.ts';
	import { sites } from '@localnetwork/ui/sites.ts';
	import locallibrary from '@localnetwork/ui/sites/locallibrary.ts';
	import localnetwork from '@localnetwork/ui/sites/localnetwork.ts';
	import localparty from '@localnetwork/ui/sites/localparty.ts';
	import localtoolkit from '@localnetwork/ui/sites/localtoolkit.ts';
	import prty from '@localnetwork/ui/sites/prty.ts';

	// The frame every site in localnetwork shares, around a stand-in page in the site's accent: the header with the site's
	// name and mark and the switcher to the others, and the footer. Each site has a story (site.test.ts checks), and
	// "Every site" draws them all one above the other, so a site that drifts from the rest shows.
	const { Story } = defineMeta({ title: 'Primitives/Network frame', parameters: { layout: 'fullscreen' } });

	// Signed out, with the website's sign-in. A site's own links come with its pages.
	const { actions } = siteNav(null, 0);

	// Every site draws its own header, so the page has a Main navigation for each, which a real page never has.
	const severalPages = { a11y: { config: { rules: [{ id: 'landmark-unique', enabled: false }] } } };

	const openSwitcher = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await userEvent.click(within(canvasElement).getByRole('button', { name: 'Sites in localnetwork' }));
		const switcher = within(canvasElement).getByRole('navigation', { name: 'Sites in localnetwork' });
		await expect(within(switcher).getByRole('link', { name: /^localparty / })).toHaveAttribute('aria-current', 'true');
	};

	const openMenu = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await userEvent.click(within(canvasElement).getByRole('button', { name: 'Menu' }));
	};
</script>

{#snippet frame(site: Site, mode?: 'light' | 'green')}
	<section aria-label={site.name} data-site={site.name} style={siteStyle(site)} class={['bg-bg text-fg', mode]}>
		<SiteHeader name={site.name} bars={site.bars} colors={markColors(site, sites)} {sites} links={[]} {actions} />
		<div class="container-page flex flex-col items-start gap-4 py-8">
			<p class="text-body text-muted">{site.blurb}</p>
			<div class="flex flex-wrap items-center gap-5"><a href="#top" class="btn-primary">Get started</a><a href="#top" class="link">How it works</a></div>
		</div>
		<SiteFooter name={site.name} bars={site.bars} colors={markColors(site, sites)} {sites}><a class="menu-link" href="#top">About</a><a class="menu-link" href="#top">Privacy</a></SiteFooter>
	</section>
{/snippet}

{#snippet everySite(mode?: 'light' | 'green')}
	<div class="flex flex-col gap-8">
		{#each sites as site (site.url)}{@render frame(site, mode)}{/each}
	</div>
{/snippet}

<!-- The proposed mark and accent for each site, in one mode, to pick from: the mark at the header's size and larger, and
the accent as a swatch, a button and a link. -->
{#snippet proposals(mode: 'dark' | 'light' | 'green')}
	<ul class="grid gap-4 p-6 sm:grid-cols-2 lg:grid-cols-3">
		{#each sites as site (site.url)}
			<li data-site={site.name} style={siteStyle(site)} class={['flex flex-col gap-4 card p-5', mode !== 'dark' && mode]}>
				<p class="flex items-center gap-2.5 title-face text-nav leading-none"><Mark bars={site.bars} colors={markColors(site, sites)} />{site.name}</p>
				<div class="flex items-end gap-4"><Mark bars={site.bars} colors={markColors(site, sites)} class="h-8" /><Mark bars={site.bars} colors={markColors(site, sites)} class="h-16" /></div>
				<p class="flex items-center gap-3 font-mono text-small text-muted"><span class="size-8 rounded-sm bg-accent"></span>{site.accent[mode].accent}</p>
				<div class="flex flex-wrap items-center gap-4"><a href="#top" class="btn-primary">Get started</a><a href="#top" class="link">How it works</a></div>
			</li>
		{/each}
	</ul>
{/snippet}

<Story name="Marks and accents" globals={desktop} tags={['desktop-only']} asChild>{@render proposals('dark')}</Story>

<Story name="Marks and accents, light" globals={desktop} tags={['desktop-only']} beforeEach={light} asChild>{@render proposals('light')}</Story>

<Story name="Marks and accents, green" globals={desktop} tags={['desktop-only']} beforeEach={green} asChild>{@render proposals('green')}</Story>

<Story name="Every site" parameters={severalPages} globals={desktop} tags={['desktop-only']} asChild>{@render everySite()}</Story>

<Story name="Every site, light" parameters={severalPages} globals={desktop} tags={['desktop-only']} beforeEach={light} asChild>{@render everySite('light')}</Story>

<Story name="Every site on a phone" parameters={severalPages} globals={phone} asChild>{@render everySite()}</Story>

<Story name="Every site on a phone, light" parameters={severalPages} globals={phone} beforeEach={light} asChild>{@render everySite('light')}</Story>

<Story name="Every site, green" parameters={severalPages} globals={desktop} tags={['desktop-only']} beforeEach={green} asChild>{@render everySite('green')}</Story>

<Story name="localnetwork" globals={desktop} tags={['desktop-only']} asChild>{@render frame(localnetwork)}</Story>

<Story name="localparty" globals={desktop} tags={['desktop-only']} asChild>{@render frame(localparty)}</Story>

<Story name="locallibrary" globals={desktop} tags={['desktop-only']} asChild>{@render frame(locallibrary)}</Story>

<Story name="localtoolkit" globals={desktop} tags={['desktop-only']} asChild>{@render frame(localtoolkit)}</Story>

<Story name="prty.dev" globals={desktop} tags={['desktop-only']} asChild>{@render frame(prty)}</Story>

<!-- The switcher lists every site with its mark, the current one marked. -->
<Story name="Switcher open" globals={desktop} tags={['desktop-only']} play={openSwitcher} asChild>{@render frame(localparty)}</Story>

<!-- On a phone the switcher folds into the menu, after the site's own links. -->
<Story name="Phone, menu open" globals={phone} play={openMenu} asChild>{@render frame(localparty)}</Story>
