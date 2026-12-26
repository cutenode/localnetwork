<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ChevronDown, Menu, X } from '@lucide/svelte';
	import { Dropdown } from './dropdown.svelte.ts';
	import Mark from './Mark.svelte';
	import Monogram from './Monogram.svelte';
	import { markColors, type MarkBars, type MarkColors, type Site } from './site.ts';

	/**
	 * `shortcut` is the key that opens it (announced, not drawn); `badge` a count waiting there; `also`
	 * other paths that belong to it, so it stays current on them.
	 */
	type Link = { href: string; label: string; shortcut?: string; badge?: number; also?: string[] };

	/**
	 * Who is signed in: `handle` heads the menu and `name` draws the monogram. `alert` (say, "3 requests
	 * waiting") puts a dot on the button and is read out with it. `signOut` is the form action.
	 */
	type Account = { handle: string; name: string; links: Link[]; alert?: string; signOut: string };

	/**
	 * The bar across the top of every page, the full width of the window: the logo and `links` on the
	 * left, set in the page-title face, `actions` on the right (the last one drawn as a button), then
	 * the account menu when someone is signed in. Below a laptop's width it all folds into one menu.
	 * Those widths are the header's own, in rem, so with larger text it folds sooner, however the text
	 * was enlarged, and on the narrowest it keeps only the mark of the logo.
	 * `current` is the page's path; a link is current on its own page, the pages under it, and its
	 * `also` paths. `modes`, the color mode switch, sits before the actions down to a small tablet's
	 * width. On a phone it doesn't fit beside the logo, so it moves to the foot of the menu, in a row
	 * that shows `modesLabel`. Screen readers skip that label and read the switch's own name. The
	 * phone menu puts the handle on the Account row rather than a row of its own.
	 * `name`, `bars` and `colors` are the site's own name and mark. Given `sites`, a switcher beside the logo lists every site in
	 * localnetwork, and the phone menu ends with them.
	 */
	let {
		name = 'Local Network',
		bars,
		colors,
		sites,
		links,
		actions,
		account,
		current,
		modes,
		modesLabel,
		open = $bindable(false)
	}: {
		name?: string;
		bars?: MarkBars;
		colors?: MarkColors;
		sites?: Site[];
		links: Link[];
		actions: Link[];
		account?: Account;
		current?: string;
		modes?: Snippet;
		modesLabel?: string;
		open?: boolean;
	} = $props();

	const id = $props.id();

	const accountMenu = new Dropdown();

	const siteMenu = new Dropdown();

	let menuButton = $state<HTMLButtonElement>();

	const isCurrent = (link: Link) => current !== undefined && [link.href, ...(link.also ?? [])].some((href) => current === href || current.startsWith(`${href}/`));

	const ariaCurrent = (link: Link) => (isCurrent(link) ? 'page' : undefined);

	/** Escape closes whichever menu is open and puts focus back on its button. */
	function onkeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || accountMenu.escape() || siteMenu.escape() || !open) return;

		open = false;
		menuButton?.focus();
	}

	/** A click or tap outside a dropdown closes it. */
	function onpointerdown(event: PointerEvent) {
		accountMenu.outside(event);
		siteMenu.outside(event);
	}
</script>

<svelte:window {onkeydown} {onpointerdown} />

{#snippet badge(count: number | undefined)}
	{#if count}<span class="badge ml-auto">{count}</span>{/if}
{/snippet}

{#snippet dot()}
	<span aria-hidden="true" class="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-warning ring-2 ring-bg"></span>
{/snippet}

<!-- Every site in localnetwork, with its own mark, in the switcher and at the end of the phone menu. -->
{#snippet siteItems(all: Site[], itemClass: string)}
	{#each all as site (site.url)}
		<a href={site.url} aria-current={site.name === name ? 'true' : undefined} onclick={() => (siteMenu.open = false)} class={itemClass}>
			<Mark bars={site.bars} colors={markColors(site, all)} class="h-4" />
			<span class="flex min-w-0 flex-col">{site.name}<span class="truncate text-small font-normal text-muted">{site.blurb}</span></span>
		</a>
	{/each}
{/snippet}

<!-- The account's own items, in the menu on a wide screen and at the end of the phone menu. -->
<!-- On a phone the handle rides on the first item, Account (see nav.ts), rather than taking a row. -->
{#snippet accountItems(signedIn: Account, itemClass: string, withHandle = false)}
	{#each signedIn.links as link, index (link.href)}
		<a href={link.href} aria-current={ariaCurrent(link)} aria-keyshortcuts={link.shortcut} onclick={() => (accountMenu.open = false)} class={itemClass}>
			{link.label} {@render badge(link.badge)}
			{#if withHandle && index === 0}<span class="ml-auto min-w-0 truncate pl-4 text-small font-normal text-muted">{signedIn.handle}</span>{/if}
		</a>
	{/each}
	<form method="POST" action={signedIn.signOut} class="flex">
		<button class={[itemClass, 'w-full text-left']}>Sign out</button>
	</form>
{/snippet}

<!-- Stays at the top of the window as the page scrolls, above the page's own popovers (z-30) and under the edit bar
(z-40). Named, so it holds still over the page while a navigation changes the page under it (routes/layout.css). -->
<header class="@container sticky top-0 z-35 border-b border-line bg-bg print:hidden" style:view-transition-name="site-header" style:view-transition-class="still">
	<div class="flex min-h-16 items-center gap-x-8 px-4 @min-[40rem]:px-7">
		<a href="/" class="flex shrink-0 items-center gap-2.5 title-face text-nav leading-none whitespace-nowrap text-fg no-underline">
			<Mark {bars} {colors} />
			<span class="@max-[20rem]:sr-only">{name}</span>
		</a>
		{#if sites}
			<div bind:this={siteMenu.root} onfocusout={siteMenu.focusout} class="relative -ms-7 @max-[64rem]:hidden">
				<button bind:this={siteMenu.button} type="button" aria-expanded={siteMenu.open} aria-controls="{id}-sites" onclick={() => (siteMenu.open = !siteMenu.open)} class="btn-icon text-muted hover:text-fg">
					<span class="sr-only">Sites in localnetwork</span>
					<ChevronDown size={16} />
				</button>
				{#if siteMenu.open}
					<nav id="{id}-sites" aria-label="Sites in localnetwork" class="absolute top-full start-0 z-30 mt-1.5 flex w-72 flex-col gap-0.5 rounded-md border border-line-strong bg-raised p-1.5">
						{@render siteItems(sites, 'flex min-h-12 items-center gap-3 rounded-md px-3 py-1.5 text-small font-medium text-fg no-underline transition-colors hover:bg-well aria-[current=true]:bg-well')}
					</nav>
				{/if}
			</div>
		{/if}
		<!-- The Style lab's "Title type" nav: the current page in full, the rest in the quiet text color, which reads at
		4.5:1 where the lab's dimmed white didn't. -->
		<nav aria-label="Main" class="hidden flex-auto gap-x-5 @min-[64rem]:flex">
			{#each links as link (link.href)}<a href={link.href} aria-current={ariaCurrent(link)} aria-keyshortcuts={link.shortcut} class="menu-link title-face text-nav leading-none whitespace-nowrap transition-colors">{link.label}</a>{/each}
		</nav>
		<div class="ml-auto flex items-center gap-x-5">
			{#if modes}<div class="@max-[40rem]:hidden">{@render modes()}</div>{/if}
			{#each actions as link, index (link.href)}
				<a href={link.href} aria-current={ariaCurrent(link)} aria-keyshortcuts={link.shortcut} class={['@max-[64rem]:hidden', index === actions.length - 1 ? 'btn-secondary btn-sm aria-[current=page]:border-fg-subtle' : 'menu-link text-small']}>{link.label}</a>
			{/each}
			{#if account}
				<div bind:this={accountMenu.root} onfocusout={accountMenu.focusout} class="relative -mr-1.5 @max-[64rem]:hidden">
					<button
						bind:this={accountMenu.button}
						type="button"
						aria-expanded={accountMenu.open}
						aria-controls="{id}-account"
						onclick={() => (accountMenu.open = !accountMenu.open)}
						class="btn-icon relative"
					>
						<!-- Named in words, since the monogram's letters alone don't say what it opens. -->
						<span class="sr-only">{['Account', account.handle, account.alert].filter(Boolean).join(', ')}</span>
						<Monogram name={account.name} size="sm" />
						{#if account.alert}{@render dot()}{/if}
					</button>
					{#if accountMenu.open}
						<div id="{id}-account" class="absolute top-full right-0 z-30 mt-1.5 flex w-60 flex-col gap-0.5 rounded-md border border-line-strong bg-raised p-1.5">
							<p class="truncate border-b border-line px-3 pt-1.5 pb-2.5 mb-1 text-small font-medium text-fg">{account.handle}</p>
							{@render accountItems(account, 'flex min-h-10 items-center gap-2.5 rounded-md px-3 text-small text-muted no-underline transition-colors hover:bg-well hover:text-fg aria-[current=page]:text-fg')}
						</div>
					{/if}
				</div>
			{/if}
			<button
				bind:this={menuButton}
				type="button"
				aria-expanded={open}
				aria-controls="{id}-menu"
				aria-label={open ? 'Close menu' : ['Menu', account?.alert].filter(Boolean).join(', ')}
				onclick={() => (open = !open)}
				class="btn-icon relative -mr-2 text-fg @min-[64rem]:hidden"
			>
				{#if open}<X size={20} />{:else}<Menu size={20} />{/if}
				{#if account?.alert && !open}{@render dot()}{/if}
			</button>
		</div>
	</div>
	{#if open}
		{@const rowClass = 'flex min-h-12 w-full items-center gap-2 text-body font-medium text-fg no-underline'}
		<nav id="{id}-menu" data-site-menu aria-label="Menu" class="flex max-h-[calc(100dvh-4rem)] flex-col overflow-y-auto overscroll-contain border-t border-line px-4 pt-2 pb-4 @min-[40rem]:px-7 @min-[64rem]:hidden">
			<div class="flex flex-col divide-y divide-line">
				{#each links as link (link.href)}<a href={link.href} aria-current={ariaCurrent(link)} aria-keyshortcuts={link.shortcut} class={rowClass}>{link.label}</a>{/each}
			</div>
			<div class="mt-2 flex flex-col divide-y divide-line border-t border-line-strong pt-2">
				{#each actions as link (link.href)}<a href={link.href} aria-current={ariaCurrent(link)} aria-keyshortcuts={link.shortcut} class={rowClass}>{link.label}</a>{/each}
			</div>
			{#if account}
				<div class="mt-2 flex flex-col divide-y divide-line border-t border-line-strong pt-2">
					{@render accountItems(account, rowClass, true)}
				</div>
			{/if}
			{#if sites}
				<div class="mt-2 flex flex-col divide-y divide-line border-t border-line-strong pt-2">
					{@render siteItems(sites, `${rowClass} py-1.5`)}
				</div>
			{/if}
			{#if modes}
				<div class="mt-2 border-t border-line-strong pt-2 @min-[40rem]:hidden">
					<div class={[rowClass, 'flex-wrap justify-between']}>
						<!-- Hidden from screen readers, since the switch's own label names it. -->
						{#if modesLabel}<span aria-hidden="true">{modesLabel}</span>{/if}
						{@render modes()}
					</div>
				</div>
			{/if}
		</nav>
	{/if}
</header>
