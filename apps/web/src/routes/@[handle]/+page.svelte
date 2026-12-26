<script lang="ts">
	import { Bookmark, BookmarkCheck, CalendarPlus, Clock, ExternalLink, MapPin } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import Avatar from '#lib/components/Avatar.svelte';
	import FollowButton from '#lib/components/FollowButton.page-only.svelte';
	import FormMessage from '#lib/components/FormMessage.svelte';
	import ManageLink from '#lib/components/ManageLink.svelte';
	import PerformerFacts, { performerFacts } from '#lib/components/PerformerFacts.svelte';
	import ProfileTabs from '#lib/components/ProfileTabs.svelte';
	import ShareOnBluesky from '#lib/components/ShareOnBluesky.page-only.svelte';
	import SignInAgain from '#lib/components/SignInAgain.svelte';
	import { accountLabel, placeLabel, profileHref } from '#lib/format.ts';
	import { morphName } from '#lib/page-transitions.ts';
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

	// `#follow` lets sign-in say it's to follow them, and brings them back to the button.
	const followLogin = (viewer: Viewer | null) => (viewer ? undefined : `/login?next=${encodeURIComponent(`${profileHref(data.account)}#follow`)}`);
</script>

{#snippet profilePage(visitor: boolean)}
{@const viewer = visitor ? null : data.viewer}
{@const inquire = inquires(viewer)}
<div class="border-b border-line" style:view-transition-name={morph?.card} style:view-transition-class="hero">
	<div class="container-page flex flex-col gap-6 py-10 sm:py-14">
		<div class="flex flex-col gap-5 sm:flex-row sm:items-end">
			<Avatar src={data.profile?.avatarUrl} name={data.name} size="2xl" transition={morph?.photo} />
			<div class="flex min-w-0 flex-1 flex-col gap-2">
				<h1 class="w-fit text-title" style:view-transition-name={morph?.name} style:view-transition-class="text">{data.name}</h1>
				{#if performer?.tagline}<p class="text-lede text-fg-soft sm:text-intro">{performer.tagline}</p>{/if}
				<p class="flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted">
					{#if basics && basics.name !== data.name}<span>{basics.name}</span>{/if}
					<span class="break-all">{accountLabel(data.account)}</span>
					{#if place}<span class="inline-flex items-center gap-1.5"><MapPin class="size-4" />{place}</span>{/if}
					{#if data.pronouns}<span>{data.pronouns}</span>{/if}
					{#if performer?.activeSince}<span class="inline-flex items-center gap-1.5"><Clock class="size-4" />Playing since {performer.activeSince}</span>{/if}
				</p>
				{#if !data.profile}<p class="text-small text-muted">Hasn't set up a profile yet.</p>{/if}
			</div>
		</div>
		{#if performer?.genres?.length}
			<ul class="flex flex-wrap gap-1.5" aria-label="Sound">
				{#each performer.genres as genre, index (index)}<li><Tag href="/djs?genres={encodeURIComponent(genre)}">{genre}</Tag></li>{/each}
			</ul>
		{/if}
		<div id="follow" class="flex flex-wrap gap-2 empty:hidden">{#if inquire && !viewer}<a href="/login?next={encodeURIComponent(profileHref(data.account))}" class="btn-primary"><CalendarPlus class="size-4" />Sign in to book</a>{:else if inquire}<a href="/dashboard/bookings/new?performer={encodeURIComponent(data.profile?.uri ?? "")}" class="btn-primary"><CalendarPlus class="size-4" />Send inquiry</a>{/if}{#if visitor && data.profile}<FollowButton follow={null} loginHref={followLogin(null)} />{:else if data.follow}{#await data.follow}<FollowButton follow={undefined} loginHref={followLogin(viewer)} />{:then follow}<FollowButton {follow} loginHref={followLogin(viewer)} />{/await}{/if}{#if viewer && data.saved !== null}<form method="POST" action={data.saved ? '?/unplan' : '?/plan'} use:enhance><button class="btn-secondary">{#if data.saved}<BookmarkCheck class="size-4" />Saved{:else}<Bookmark class="size-4" />Save{/if}</button></form>{/if}{#if !data.role}<ManageLink {viewer} profile={data.account} />{/if}<ShareOnBluesky meta={data.meta} /></div>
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

<!-- At a glance comes first in the page, so a phone shows it before the tabs; a wide screen puts it atop the side column. -->
<div class="container-page grid gap-x-10 gap-y-8 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] lg:grid-rows-[auto_1fr]">
	{#if glance}
		<section aria-labelledby="glance" class="card flex min-w-0 flex-col gap-4 self-start p-5 lg:col-start-2 lg:row-start-1">
			<h2 id="glance" class="section-title">At a glance</h2>
			<PerformerFacts performer={glance} />
		</section>
	{/if}

	<div class="flex min-w-0 flex-col lg:col-start-1 lg:row-span-2 lg:row-start-1">
		{#key data.account.did}
			<ProfileTabs profile={data.profile} href={profileHref(data.account)} sets={data.sets} dj={data.dj} pressKits={data.pressKits} shows={data.shows} requested={page.url.searchParams.get('tab')} />
		{/key}
	</div>

	<aside class={['flex min-w-0 flex-col gap-6 empty:hidden lg:col-start-2', glance ? 'lg:row-start-2' : 'lg:row-span-2 lg:row-start-1']}>
		{#if cities.length}
			<section aria-labelledby="books-in" class="card flex flex-col gap-3 p-5 text-small">
				<h2 id="books-in" class="section-title">Books shows in</h2>
				<ul class="flex flex-col gap-1.5">
					{#each cities as city, index (index)}<li>{city}</li>{/each}
				</ul>
			</section>
		{/if}
		{#if basics?.links?.length}
			<section aria-labelledby="links" class="card flex flex-col gap-3 p-5">
				<h2 id="links" class="section-title">Links</h2>
				<ul class="flex flex-col gap-2 text-small">
					{#each basics.links as link, index (index)}
						<li><a class="link inline-flex items-center gap-1.5" href={webHref(link.url)} rel="noopener noreferrer nofollow" target="_blank">{link.label ?? labelFor(LINK_KINDS, link.kind)}<ExternalLink class="size-3 opacity-70" /></a></li>
					{/each}
				</ul>
			</section>
		{/if}
		{#if performer}
			<p class="px-1 text-small text-muted">DJ? <a class="link" href="/tools/locallibrary">Get locallibrary</a> to show your sets and how you play.</p>
		{/if}
		{#if data.profile}
			<section aria-labelledby="record" class="flex flex-col gap-1.5 px-1 text-caption text-fg-subtle">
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
