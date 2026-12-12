<script lang="ts">
	import './layout.css';
	import { onMount } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import favicon from '#lib/assets/favicon.svg';
	import { clearSignedOutDrafts } from '#lib/signed-out-drafts.ts';
	import FlagPreviewBanner from '#lib/components/FlagPreviewBanner.svelte';
	import SocialMeta from '#lib/components/SocialMeta.svelte';
	import { type NavLink, siteNav } from '#lib/nav.ts';
	import ModeSwitch from '#lib/ui/ModeSwitch.svelte';
	import Mark from '#lib/ui/Mark.svelte';
	import SiteHeader from '#lib/ui/SiteHeader.svelte';
	import { hotkeys, hotkeyTarget, loadHotkeyPreference, setHotkeysEnabled } from '#lib/hotkeys.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { applyColorScheme, SCHEME_COLORS, type ColorScheme } from '#lib/color-scheme.ts';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	onMount(() => {
		// A sign-out is a full page load, landing here whether or not the page it came from had hydrated.
		clearSignedOutDrafts();
		// Says the page is interactive, so the end-to-end tests can wait for it instead of guessing.
		document.documentElement.setAttribute('data-hydrated', '');
	});

	/** A key for aria-keyshortcuts, only while keyboard shortcuts are on. */
	const shortcut = (key: string) => (hotkeys.enabled ? key : undefined);

	const nav = $derived(siteNav(data.viewer, data.pendingRequests));

	const withShortcut = (link: NavLink) => ({ ...link, shortcut: shortcut(link.key) });

	let menuOpen = $state(false);

	// The server rendered this mode; the header's switch changes it in place and keeps the pick in a cookie.
	let picked = $state<ColorScheme>();

	const scheme = $derived(picked ?? data.colorScheme ?? 'dark');

	const schemeLabels = $derived({ auto: m.mode_auto(), dark: m.mode_dark(), light: m.mode_light(), green: m.mode_green() });

	/**
	 * Switches the page, sweeping the new mode across it in a circle from the switch. Without view transitions, or
	 * under reduced motion, it just switches.
	 */
	async function pickScheme(next: ColorScheme, from: { x: number; y: number }) {
		const apply = () => {
			picked = next;
			applyColorScheme(next);
		};

		if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();

		const radius = Math.hypot(Math.max(from.x, innerWidth - from.x), Math.max(from.y, innerHeight - from.y));

		// A skipped transition still applies the mode; it only loses the sweep.
		await document
			.startViewTransition(apply)
			.ready.then(() =>
				document.documentElement.animate(
					{ clipPath: [`circle(0px at ${from.x}px ${from.y}px)`, `circle(${radius}px at ${from.x}px ${from.y}px)`] },
					{ duration: 550, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' }
				)
			)
			.catch(() => undefined);
	}

	afterNavigate(() => {
		menuOpen = false;
	});

	// The header's keys, plus a few for pages it doesn't link to. Signed out, the dashboard's go through sign-in.
	const shortcuts = $derived<Record<string, string>>({
		h: '/',
		a: '/about',
		p: '/privacy',
		m: '/match',
		d: '/for/djs',
		k: '/for/promoters',
		i: '/for',
		b: '/dashboard/bookings',
		n: '/dashboard/projects/new',
		c: '/djs?unclaimed=on',
		...Object.fromEntries([...nav.links, ...nav.actions, ...(nav.account?.links ?? [])].map((link) => [link.key.toLowerCase(), link.href]))
	});

	$effect(() => {
		loadHotkeyPreference();
	});

	function onkeydown(event: KeyboardEvent) {
		const href = hotkeyTarget(event, shortcuts);

		if (!href) return;
		event.preventDefault();
		void goto(href);
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<!-- The browser's bar matches the page's bg token: the picked mode's, or whichever the system asks for. -->
	{#if scheme === 'auto'}
		<meta name="theme-color" content={SCHEME_COLORS.dark.ground} media="(prefers-color-scheme: dark)" />
		<meta name="theme-color" content={SCHEME_COLORS.light.ground} media="(prefers-color-scheme: light)" />
	{:else}
		<meta name="theme-color" content={SCHEME_COLORS[scheme].ground} />
	{/if}
</svelte:head>

<!-- Public pages' loads say what they are. The pages search engines skip (see isUnlisted) set their own title. -->
{#if page.data.meta}<SocialMeta meta={page.data.meta} />{/if}

<svelte:window {onkeydown} />

<a href="#main" class="sr-only rounded-md focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-50 focus:bg-fg focus:px-3 focus:py-2 focus:text-fg-inverse">{m.skip_to_content()}</a>

<!-- A screen tall at least, header included, so the footer starts just below the fold: when a page's streamed parts come
in longer or shorter than their placeholders, nothing on screen moves, and a desktop's scrollbar doesn't come and go.
Paper has no fold. -->
<div class="flex min-h-svh flex-col print:block print:min-h-0">
	<SiteHeader
		links={nav.links.map(withShortcut)}
		actions={nav.actions.map(withShortcut)}
		account={nav.account && { ...nav.account, links: nav.account.links.map(withShortcut) }}
		current={page.url.pathname}
		modes={data.flags?.lightMode ? modeSwitch : undefined}
		modesLabel={m.mode_switch()}
		bind:open={menuOpen}
	/>
	{#snippet modeSwitch()}<ModeSwitch {scheme} label={m.mode_switch()} labels={schemeLabels} onpick={pickScheme} />{/snippet}

	<main id="main" class="flex-1">
		{#if data.flagPreview && Object.keys(data.flagPreview).length > 0}
			<div class="container-page pt-4"><FlagPreviewBanner preview={data.flagPreview} /></div>
		{/if}
		{@render children()}
	</main>
</div>

<!-- The dashboard's tabs are fixed to the bottom on a phone, so its footer finishes above them. -->
<!-- The full width of the window, like the header. On a desktop the header already carries the logo, so the links sit
on the right; a phone's footer starts with it. -->
<footer class={['border-t border-line print:hidden', page.url.pathname.startsWith('/dashboard') && 'max-lg:pb-[calc(3.5rem+env(safe-area-inset-bottom))]']}>
	<a href="/" class="mx-4 mt-6 flex w-fit items-center gap-2 title-face text-small leading-none text-fg no-underline sm:mx-7 lg:hidden">
		<Mark class="h-4" />
		{m.footer_home()}
	</a>
	<div class="flex flex-wrap items-center gap-x-5.5 gap-y-1 px-4 py-4 text-small font-semibold sm:px-7 lg:justify-end lg:py-6">
		<a class="menu-link" href="/about" aria-keyshortcuts={shortcut('A')}>{m.footer_how_it_works()}</a>
		<a class="menu-link" href="/for" aria-keyshortcuts={shortcut('I')}>{m.footer_who_its_for()}</a>
		<a class="menu-link" href="/privacy" aria-keyshortcuts={shortcut('P')}>{m.footer_privacy()}</a>
		<a class="menu-link" href="/tools">{m.footer_tools()}</a>
		<!-- Signed out, or when reports don't go to userinput.app for them, /report sends people on to GitHub, so the link says so. -->
		<a class="menu-link" href="/report?from={encodeURIComponent(page.url.pathname)}">{data.viewer && data.reportsToUserinput ? m.footer_report_bug() : m.footer_report_bug_github()}</a>
		<button type="button" class="menu-link inline-flex min-h-9 items-center gap-2" aria-pressed={hotkeys.enabled} onclick={() => setHotkeysEnabled(!hotkeys.enabled)}>{hotkeys.enabled ? m.footer_shortcuts_on() : m.footer_shortcuts_off()}</button>
	</div>
</footer>
