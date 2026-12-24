<script lang="ts">
	import { Bookmark, BookmarkCheck, CalendarPlus, Clock, Ellipsis, ExternalLink, MapPin } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import Cover from '#lib/cover/Cover.svelte';
	import { defaultCover } from '#lib/cover/render.ts';
	import Avatar from '#lib/components/Avatar.svelte';
	import FollowButton from '#lib/components/FollowButton.page-only.svelte';
	import FormMessage from '#lib/components/FormMessage.svelte';
	import ManageLink, { manageHref } from '#lib/components/ManageLink.svelte';
	import PerformerFacts, { performerFacts } from '#lib/components/PerformerFacts.svelte';
	import ProfileTabs from '#lib/components/ProfileTabs.svelte';
	import ShareOnBluesky from '#lib/components/ShareOnBluesky.page-only.svelte';
	import SignInAgain from '#lib/components/SignInAgain.svelte';
	import { accountLabel, placeLabel, profileHref } from '#lib/format.ts';
	import { emWidth } from '#lib/og/fit.ts';
	import { morphName } from '#lib/page-transitions.ts';
	import { fitName, fitRows, lineCount } from '#lib/profile-header.ts';
	import { LINK_KINDS, labelFor } from '#lib/taxonomy/options.ts';
	import Tag from '@localnetwork/ui/Tag.svelte';
	import type { Viewer } from '#lib/types.ts';
	import { webHref } from '#lib/web-url.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// An account without a profile record still has this page, with only its name.
	const basics = $derived(data.profile?.record.basics);

	const performer = $derived(data.profile?.record.performer);

	const promoter = $derived(data.profile?.record.promoter);

	const place = $derived(placeLabel(basics?.location));

	// The header a DJ's card opens into, and the photo and name it grows into (PerformerCard names them the same), when
	// there's a profile to match.
	const morph = $derived(
		data.profile
			? { card: morphName('card', data.profile.uri), photo: morphName('photo', data.profile.uri), name: morphName('name', data.profile.uri) }
			: undefined
	);

	// The cities a promoter books in that this app can name: another app's kind of place has no label.
	const cities = $derived(promoter?.cities?.map(placeLabel).filter(Boolean) ?? []);

	// What a promoter books on, which leads the page on a phone and tops the side column on a wide screen.
	const glance = $derived(performer && performerFacts(performer).length ? performer : null);

	// A listed DJ takes inquiries from anyone but themself.
	const inquires = (viewer: Viewer | null) => data.bookable && viewer?.did !== data.account.did;

	// The cover the page opens on: their generated one, seeded from their DID, so it never changes.
	const cover = $derived(defaultCover(data.account.did));

	// The cover runs into the page: an eased fade to the page's ground, so the name on its end reads in every mode.
	const FADE =
		'linear-gradient(to top, var(--color-bg) 0%, color-mix(in srgb, var(--color-bg) 94%, transparent) 10%, color-mix(in srgb, var(--color-bg) 84%, transparent) 20%, color-mix(in srgb, var(--color-bg) 70%, transparent) 30%, color-mix(in srgb, var(--color-bg) 54%, transparent) 40%, color-mix(in srgb, var(--color-bg) 38%, transparent) 50%, color-mix(in srgb, var(--color-bg) 24%, transparent) 60%, color-mix(in srgb, var(--color-bg) 13%, transparent) 70%, color-mix(in srgb, var(--color-bg) 5%, transparent) 82%, transparent 95%)';

	/**
	 * Where the name block goes. `beside`: name, tagline and details beside the picture, spanning its height with even
	 * gaps. `split`: the tagline wraps (or it's a phone), so the name and tagline sit on the picture's foot and the
	 * details drop under it.
	 * `below`: the name fills the space beside the picture, and the tagline and details run under it.
	 * A phone never keeps `beside`, so it draws `beside`, the layout the page is served in, as `split`: the header doesn't
	 * move when the measuring picks `split` (Lighthouse's layout shift).
	 */
	let layout = $state<'beside' | 'split' | 'below'>('beside');

	// The genres shown before "+N genres", and whether the reader opened the rest.
	let shownGenres = $state(Infinity);

	let allGenres = $state(false);

	/** Sizes the name and picks the layout and the genres, once the header is drawn and whenever its width changes. */
	function fitHeader(header: HTMLElement) {
		let width = 0;
		let running = false;

		async function fit() {
			if (running) return;
			running = true;
			const wide = matchMedia('(min-width: 40rem)').matches;
			const title = header.querySelector<HTMLElement>('[data-name]');
			const tagline = header.querySelector<HTMLElement>('[data-tagline]');
			const max = wide ? 48 : 36;
			const min = wide ? 28 : 22;

			layout = 'beside';
			await tick();

			if (title && fitName(title, max, min).wraps) layout = 'below';
			else if (!wide || (tagline && lineCount(tagline) > 1)) layout = 'split';
			await tick();

			// Beside the picture a tagline gets two lines; a longer one goes under it, with the details.
			if (layout === 'split' && tagline && lineCount(tagline) > 2) layout = 'below';
			await tick();

			if (title) fitName(title, max, min);
			const list = header.querySelector<HTMLElement>('[data-genres]');

			if (list && !allGenres) {
				const items = [...list.querySelectorAll<HTMLElement>('[data-genre]')];
				const more = list.querySelector<HTMLElement>('[data-more]');

				if (more) shownGenres = fitRows(items, more, wide ? 1 : 2, (hidden) => `+${hidden} ${hidden === 1 ? 'genre' : 'genres'}`);
			}

			running = false;
		}

		const sized = new ResizeObserver(([entry]) => {
			if (Math.round(entry.contentRect.width) === width) return;
			width = Math.round(entry.contentRect.width);
			// On the next frame, so the header's own change in height isn't part of this one's resizing.
			requestAnimationFrame(() => void fit());
		});

		sized.observe(header);
		void document.fonts.ready.then(fit);

		return () => sized.disconnect();
	}

	/** Shows every genre. The chip hides, so focus moves to the first genre it showed rather than dropping to the page. */
	async function openGenres(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
		const first = shownGenres;
		const list = event.currentTarget.closest('[data-genres]');
		allGenres = true;
		shownGenres = Infinity;
		await tick();
		list?.querySelectorAll('[data-genre]')[first]?.querySelector('a')?.focus();
	}

	// `#follow` lets sign-in say it's to follow them, and brings them back to the button.
	const followLogin = (viewer: Viewer | null) => (viewer ? undefined : `/login?next=${encodeURIComponent(`${profileHref(data.account)}#follow`)}`);
</script>

{#snippet profilePage(visitor: boolean)}
{@const viewer = visitor ? null : data.viewer}
{@const inquire = inquires(viewer)}
{@const manage = data.role ? null : manageHref(viewer, data.account)}
{@const saves = !!viewer && data.saved !== null}
{@const primary = inquire}
{@const more = saves || !!manage}
<!-- The profile opens on its cover, which fades into the page; the picture and name sit on the end of the fade. On a wide
     screen the buttons stand in the side column, ending level with the genres, and the name may run over them. -->
<div class="relative" style:view-transition-name={morph?.card} style:view-transition-class="hero">
	<div class="relative h-53 overflow-hidden sm:h-111">
		<Cover {cover} kind="band" class="absolute inset-0 h-full" />
		<div class="absolute inset-0" style:background={FADE}></div>
	</div>
	<div class="container-page relative -mt-21 grid gap-y-3 pb-3 sm:-mt-30 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-x-16" {@attach fitHeader}>
		<div class={['grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 sm:gap-x-5 lg:col-span-2 lg:col-start-1 lg:row-start-1', layout === 'beside' ? 'grid-rows-[1fr_auto_auto_auto] sm:grid-rows-[auto_1fr_auto_1fr_auto]' : 'grid-rows-[1fr_auto_auto_auto]']}>
			<div class={['col-start-1 row-start-1', layout === 'beside' ? 'row-span-3 self-end sm:row-span-5 sm:row-start-1 sm:self-start' : layout === 'split' ? 'row-span-3 self-end' : 'row-span-2 self-end']}>
				<Avatar src={data.profile?.avatarUrl} name={data.name} size="2xl" transition={morph?.photo} />
			</div>
			<!-- Its width in the title face sizes it on a phone until it's measured (the style below). -->
			<h1 data-name style:view-transition-name={morph?.name} style:view-transition-class="text" style:--name-em={emWidth(data.name)} class={['col-start-2 w-fit max-w-full text-title wrap-anywhere', layout === 'beside' ? 'row-start-2 sm:row-start-1 sm:-mt-[0.13em]' : 'row-start-2', layout === 'below' && 'pb-1']}>{data.name}</h1>
			{#if performer?.tagline}<p data-tagline class={['text-small leading-tight text-fg-soft sm:text-lede lg:me-88', layout === 'below' ? 'col-span-2 col-start-1 row-start-3 mt-3' : 'col-start-2 row-start-3', layout === 'split' && 'mt-1 line-clamp-2', layout === 'beside' && 'mt-1 line-clamp-2 sm:mt-0 sm:line-clamp-none']}>{performer.tagline}</p>{/if}
			<p class={['flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-muted sm:gap-x-4 sm:text-body lg:me-88', layout === 'beside' ? 'col-span-2 col-start-1 row-start-4 mt-3 sm:col-span-1 sm:col-start-2 sm:row-start-5 sm:mt-0' : 'col-span-2 col-start-1 row-start-4', layout === 'split' && 'mt-3', layout === 'below' && 'mt-1.5']}>
				{#if basics && basics.name !== data.name}<span>{basics.name}</span>{/if}
				<span class="break-all">{accountLabel(data.account)}</span>
				{#if place}<span class="inline-flex items-center gap-1.5"><MapPin class="size-4" />{place}</span>{/if}
				{#if data.pronouns}<span>{data.pronouns}</span>{/if}
				<!-- Booking says it too, when there is one. -->
				{#if performer?.activeSince && !glance}<span class="inline-flex items-center gap-1.5"><Clock class="size-4" />Playing since {performer.activeSince}</span>{/if}
				{#if !data.profile}<span>Hasn't set up a profile yet.</span>{/if}
			</p>
		</div>
		{#if performer?.genres?.length}
			<!-- As many genres as fill a row (two on a phone), then a chip that shows the rest. -->
			<ul data-genres class="flex flex-wrap gap-x-1.5 gap-y-1 lg:col-start-1 lg:row-start-2" aria-label="Sound">
				{#each performer.genres as genre, index (index)}<li data-genre hidden={index >= shownGenres}><Tag href="/djs?genres={encodeURIComponent(genre)}">{genre}</Tag></li>{/each}
				<li data-more hidden={allGenres || shownGenres >= performer.genres.length}><button type="button" class="chip cursor-pointer text-muted" onclick={openGenres}>More genres</button></li>
			</ul>
		{/if}
		<!-- Send inquiry and a menu of the rest (Save, Manage) over Follow and Share. -->
		<div id="follow" class={['mt-2 grid gap-2 empty:hidden sm:mt-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-end', more ? 'grid-cols-[minmax(0,1fr)_3rem_2.5rem]' : 'grid-cols-[minmax(0,1fr)_auto]']}>
			{#if primary && !viewer}<a href="/login?next={encodeURIComponent(profileHref(data.account))}" class={['btn-primary', more ? 'col-span-2' : 'col-span-full']}><CalendarPlus class="size-4" />Sign in to book</a>{:else if primary}<a href="/dashboard/bookings/new?performer={encodeURIComponent(data.profile?.uri ?? "")}" class={['btn-primary', more ? 'col-span-2' : 'col-span-full']}><CalendarPlus class="size-4" />Send inquiry</a>{/if}
			{#if more}
				<details class={['relative', primary ? 'col-start-3 row-start-1' : 'col-start-3']}>
					<summary class="btn-secondary w-full cursor-pointer list-none px-0 [&::-webkit-details-marker]:hidden" aria-label="More"><Ellipsis class="size-4" /></summary>
					<div class="absolute end-0 top-full z-30 mt-2 flex min-w-56 flex-col rounded-sm border border-line-strong bg-card p-2 shadow-lg">
						{#if saves}<form method="POST" action={data.saved ? '?/unplan' : '?/plan'} use:enhance><button class="flex w-full cursor-pointer items-center gap-2 rounded-xs px-3 py-2 text-body text-fg hover:bg-raised">{#if data.saved}<BookmarkCheck class="size-4" />Saved to your planner{:else}<Bookmark class="size-4" />Save to your planner{/if}</button></form>{/if}
						{#if manage}<ManageLink {viewer} profile={data.account} menu />{/if}
					</div>
				</details>
			{/if}
			{#if visitor && data.profile}<FollowButton follow={null} loginHref={followLogin(null)} short class="col-start-1 w-full" />{:else if data.follow}{#await data.follow}<FollowButton follow={undefined} loginHref={followLogin(viewer)} short class="col-start-1 w-full" />{:then follow}<FollowButton {follow} loginHref={followLogin(viewer)} short class="col-start-1 w-full" />{/await}{/if}
			<ShareOnBluesky meta={data.meta} short class={['px-3', more ? 'col-span-2' : '']} />
		</div>
	</div>
</div>

{#if form?.error && !form.values}
	<div class="container-page mt-6">
		{#if form.reauth && data.viewer}<SignInAgain did={data.viewer.did} next={page.url.pathname} error={form.error} />{:else}<FormMessage {form} />{/if}
	</div>
{:else if data.role && !visitor && page.url.searchParams.get('saved') === 'promoting'}
	<!-- The save that turned promoting on added a part of the dashboard (savePage's `?saved=`). -->
	<div class="container-page mt-6"><p class="notice notice-info">Your dashboard has a Promoter section now, starting with <a class="link" href="/dashboard/promoter">Book DJs</a>.</p></div>
{/if}

<!-- Booking comes first in the page, so a phone shows it before the tabs; a wide screen puts it atop the side column. -->
<div class="container-page grid gap-x-16 gap-y-8 pt-2 pb-16 lg:grid-cols-[minmax(0,1fr)_18rem] lg:grid-rows-[auto_1fr]">
	{#if glance}
		<!-- Its heading sits in a band as tall as the tabs', so both columns start on one line. -->
		<section aria-labelledby="glance" class="flex min-w-0 flex-col gap-4 self-start lg:col-start-2 lg:row-start-1">
			<h2 id="glance" class="section-title flex min-h-9 items-end pb-2.5">Booking</h2>
			<PerformerFacts performer={glance} />
		</section>
	{/if}

	<div class="flex min-w-0 flex-col lg:col-start-1 lg:row-span-2 lg:row-start-1">
		{#key data.account.did}
			<ProfileTabs profile={data.profile} href={profileHref(data.account)} sets={data.sets} dj={data.dj} pressKits={data.pressKits} shows={data.shows} requested={page.url.searchParams.get('tab')} />
		{/key}
	</div>

	<aside class={['flex min-w-0 flex-col gap-10 empty:hidden lg:col-start-2', glance ? 'lg:row-start-2' : 'lg:row-span-2 lg:row-start-1']}>
		{#if cities.length}
			<section aria-labelledby="books-in" class="flex flex-col gap-3">
				<h2 id="books-in" class="section-title">Books shows in</h2>
				<ul class="flex flex-col gap-1.5">
					{#each cities as city, index (index)}<li>{city}</li>{/each}
				</ul>
			</section>
		{/if}
		{#if basics?.links?.length}
			<section aria-labelledby="links" class="flex flex-col gap-3">
				<h2 id="links" class="section-title">Links</h2>
				<ul class="flex flex-col gap-3">
					{#each basics.links as link, index (index)}
						<li><a class="link inline-flex items-center gap-1.5" href={webHref(link.url)} rel="noopener noreferrer nofollow" target="_blank">{link.label ?? labelFor(LINK_KINDS, link.kind)}<ExternalLink class="size-3 opacity-70" /></a></li>
					{/each}
				</ul>
			</section>
		{/if}
		{#if performer}
			<p class="text-muted">DJ? <a class="link" href="/tools/locallibrary">Get locallibrary</a> to show your sets and how you play.</p>
		{/if}
		{#if data.profile}
			<section aria-labelledby="record" class="flex flex-col gap-1.5 text-caption text-fg-subtle">
				<h2 id="record" class="eyebrow">On the AT Protocol</h2>
				<p class="font-mono break-all">{data.profile.uri}</p>
			</section>
		{/if}
	</aside>
</div>
{/snippet}

{#if data.Editor}
	<data.Editor edit={data} name={data.name} avatarUrl={data.profile?.avatarUrl ?? null} {form} page={profilePage} />
{:else}
	{@render profilePage(false)}
{/if}

<style>
	/* Until it's measured, a phone draws the name at about the size fitHeader will give it, so nothing moves after the
	   first paint and the name is the page's Largest Contentful Paint: the width beside the picture (the screen less 2rem
	   of gutters, the 5rem picture and its 0.75rem gap) over the name's width in the title face (og/fit.ts's emWidth),
	   which is never narrower than it's drawn, so a name that fits on one line starts on one. Between the title's phone
	   size and fitName's 36px, as it is. fitName's sizes go on the element's own style, over this. */
	@media (width < 40rem) {
		[data-name] {
			font-size: clamp(var(--text-title), calc((100vw - 7.75rem) / var(--name-em)), 2.25rem);
		}
	}
</style>
