<script lang="ts">
	import { onMount } from 'svelte';
	import type { DjActivity } from '#lib/dj.ts';
	import type { EpkCard } from '#lib/epk.ts';
	import { PROFILE_TABS } from '#lib/profile-tabs/index.ts';
	import type { ProfileTabData } from '#lib/profile-tabs/types.ts';
	import { resolved } from '#lib/resolved.svelte.ts';
	import type { ShowView } from '#lib/types.ts';
	import EmptyState from './EmptyState.svelte';

	/**
	 * A profile's sections as tabs (a file each in lib/profile-tabs), leaving out those with nothing in them. Each tab
	 * links to `?tab=<id>`, so every tab opens without scripts too, and `requested` (that value) is the open one, or the
	 * first when there's no such tab. One section shows under a heading instead. Tabs for what streams in (`dj`,
	 * `pressKits`, `shows`) join once it arrives; null is nothing to show.
	 */
	let {
		requested,
		dj,
		pressKits = null,
		shows = null,
		...data
	}: Pick<ProfileTabData, 'profile' | 'sets' | 'href'> & {
		requested: string | null;
		dj: DjActivity[] | Promise<DjActivity[]>;
		pressKits?: EpkCard[] | null | Promise<EpkCard[] | null>;
		shows?: ShowView[] | null | Promise<ShowView[] | null>;
	} = $props();

	const djNow = resolved(() => dj, undefined);

	const pressKitsNow = resolved(() => pressKits, undefined);

	const showsNow = resolved(() => shows, undefined);

	const tabData: ProfileTabData = $derived({
		...data,
		dj: djNow.value,
		pressKits: pressKitsNow.value,
		shows: showsNow.value
	});

	const tabs = $derived(PROFILE_TABS.filter((tab) => tab.has(tabData)));

	const current = $derived(tabs.find((tab) => tab.id === requested) ?? tabs[0]);

	const isPending = $derived([tabData.dj, tabData.pressKits, tabData.shows].includes(undefined));

	// Until scripts run, arrow keys can't move between tabs, so each stays in the tab order like any link.
	let hydrated = $state(false);

	onMount(() => {
		hydrated = true;
	});

	const moves = {
		ArrowRight: (index: number, count: number) => (index + 1) % count,
		ArrowLeft: (index: number, count: number) => (index - 1 + count) % count,
		Home: () => 0,
		End: (_: number, count: number) => count - 1
	};

	const isMove = (key: string): key is keyof typeof moves => Object.hasOwn(moves, key);

	/** The tab pattern's keys: arrows, Home and End move focus along the tabs, and Enter opens one, as for any link. */
	function onkeydown(event: KeyboardEvent & { currentTarget: HTMLAnchorElement }) {
		if (!isMove(event.key)) return;
		event.preventDefault();
		const links = [...event.currentTarget.parentElement!.querySelectorAll<HTMLAnchorElement>('[role="tab"]')];

		links[moves[event.key](links.indexOf(event.currentTarget), links.length)].focus();
	}
</script>

{#if current && tabs.length > 1}
	<div class="flex flex-col gap-4">
		<!-- Words on a rule the column's width. On a phone the row runs out to the screen's edges and scrolls, its end fading.
		     The fade is fixed to the box, so the end padding is as wide as it, and the last tab clears it once scrolled to. -->
		<div role="tablist" aria-label="Profile" class="-mx-4 flex gap-6 overflow-x-auto ps-4 pe-12 shadow-[inset_0_-1px_0_var(--color-line)] [scrollbar-width:none] mask-r-from-[calc(100%-3rem)] sm:mx-0 sm:gap-8 sm:px-0 sm:mask-none">
			{#each tabs as tab (tab.id)}
				{@const selected = tab === current}
				<a
					role="tab"
					id="profile-tab-{tab.id}"
					href="?tab={tab.id}"
					aria-selected={selected}
					aria-controls={selected ? 'profile-tab-panel' : undefined}
					tabindex={hydrated ? (selected ? 0 : -1) : undefined}
					data-sveltekit-replacestate
					data-sveltekit-reset="false"
					{onkeydown}
					class="flex min-h-9 shrink-0 items-end pb-2.5 whitespace-nowrap text-body font-semibold text-muted no-underline transition-colors hover:text-fg focus-visible:-outline-offset-2 aria-selected:text-fg aria-selected:shadow-[inset_0_-2px_0_var(--color-accent)]">{tab.label}</a
				>
			{/each}
		</div>
		<div role="tabpanel" id="profile-tab-panel" aria-labelledby="profile-tab-{current.id}" tabindex="0" class="min-w-0">
			<!-- The tabs show which section this is; the heading keeps the outline under the page's h1 for the panels' h3s. -->
			<h2 class="sr-only">{current.label}</h2>
			<current.Panel data={tabData} />
		</div>
	</div>
{:else if current}
	<section aria-labelledby="profile-section" class="flex flex-col gap-4">
		<h2 id="profile-section" class="text-heading">{current.label}</h2>
		<current.Panel data={tabData} />
	</section>
{:else if isPending}
	<div aria-busy="true" class="flex flex-col gap-4">
		<span class="sr-only">Loading</span>
		<div class="h-7 w-48 animate-pulse rounded-md bg-raised"></div>
		<div class="h-28 animate-pulse rounded-xl bg-card"></div>
	</div>
{:else if data.profile}
	<EmptyState title="Nothing on this profile yet" />
{/if}
