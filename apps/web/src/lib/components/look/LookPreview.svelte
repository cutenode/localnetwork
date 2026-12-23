<script lang="ts">
	import Cover from '#lib/cover/Cover.svelte';
	import { defaultCover } from '#lib/cover/render.ts';
	import Mark from '@localnetwork/ui/Mark.svelte';
	import Monogram from '@localnetwork/ui/Monogram.svelte';
	import { addFace, paletteTokens, cornerAndTitleTokens, styleOf } from '#lib/theme/faces.ts';
	import { SITE_PALETTES, type Look, type Scheme } from '#lib/theme/theme.ts';

	/**
	 * The owner's profile drawn in a look, inside the site's own header and footer, which a theme never restyles
	 * (LOC-1221). `scheme` picks the palette, and the frame around the page follows the site in that mode. The look's
	 * colors show as picked, failing or not, so owners see what they chose. On a desktop the page takes the column's width; on
	 * a phone it's the page at 390px.
	 */
	let {
		look,
		scheme,
		width,
		owner
	}: {
		look: Look;
		scheme: Scheme;
		width: 'desktop' | 'phone';
		owner: { name: string; handle: string | null; avatarUrl: string | null; genres: string[] };
	} = $props();


	const palette = $derived(look[scheme] ?? look[look.defaultScheme]);

	const site = $derived(styleOf(paletteTokens(SITE_PALETTES[scheme])));

	const themed = $derived(palette ? styleOf({ ...paletteTokens(palette), ...cornerAndTitleTokens(look.corners, look.displayFont) }) : '');

	$effect(() => addFace(look.displayFont));

	const phone = $derived(width === 'phone');

	const shows = [
		{ key: '3kwinter', title: 'Winter Opening', where: 'Tresor, Berlin · 23:00' },
		{ key: '3ktidal', title: 'Tidal Hours', where: 'Halle Nord, Berlin · 23:00' }
	];
</script>

<div>
	<p class="sr-only">Your name, picture and genres in this look, beside sample shows and mixes.</p>
	<!-- Drawn to be seen: the sample shows and mixes aren't theirs, so screen readers get the line above instead. -->
	<div data-testid="look-preview" aria-hidden="true" class={['overflow-hidden rounded-sm border border-line', phone && 'mx-auto w-[390px] max-w-full']} style={site}>
		<div class="flex min-h-14 items-center gap-6 border-b border-line bg-bg px-4 text-fg sm:px-6">
			<span class="flex items-center gap-2 font-title text-small font-black" style:font-stretch="125%"><Mark class="h-4 text-accent" />Local Network</span>
			{#if !phone}<span class="flex gap-5 font-title text-small font-extrabold text-muted" style:font-stretch="125%"><span>Find DJs</span><span>Shows</span><span>Tools</span></span>{/if}
		</div>
		<div class="grid gap-7 bg-bg text-fg" class:p-8={!phone} class:p-4={phone} style={themed}>
			<div class="grid items-end gap-5" style:grid-template-columns={phone ? '5rem minmax(0,1fr)' : '8rem minmax(0,1fr)'}>
				<div class="aspect-square overflow-hidden rounded-lg bg-art">
					{#if owner.avatarUrl}
						<img src={owner.avatarUrl} alt="" class="size-full object-cover" />
					{:else}
						<div class="grid size-full place-items-center [&>span]:size-full [&>span]:rounded-none"><Monogram name={owner.name} size="2xl" /></div>
					{/if}
				</div>
				<div class="min-w-0">
					<p
						class="m-0 leading-none break-words"
						style:font-size={phone ? '2.25rem' : '3.5rem'}
						style:font-family="var(--theme-title-family)"
						style:font-stretch="var(--theme-title-stretch)"
						style:font-style="var(--theme-title-style)"
						style:font-weight="var(--theme-title-weight)"
						style:letter-spacing="var(--theme-title-tracking)"
					>
						{owner.name}
					</p>
					{#if owner.handle}<p class="mt-2 mb-0 text-muted">@{owner.handle}</p>{/if}
				</div>
			</div>
			{#if owner.genres.length}
				<div class="flex flex-wrap gap-2">
					{#each owner.genres as genre (genre)}<span class="rounded-full bg-acc-soft px-3 py-0.5 text-small font-semibold">{genre}</span>{/each}
				</div>
			{/if}
			<p class="m-0" style:max-width="60ch">Resident at <span class="link">Night Shift</span>, Sundays in the back room.</p>
			<div class="flex flex-wrap gap-2">
				<span class="btn-primary">Follow</span>
				<span class="btn-secondary">Ask about a booking</span>
			</div>
			<div class="flex gap-6 border-b border-line font-semibold">
				<span class="pb-2.5 text-fg" style:box-shadow="inset 0 -3px 0 var(--color-accent)">Shows</span>
				<span class="pb-2.5 text-muted">Mixes</span>
				<span class="pb-2.5 text-muted">About</span>
			</div>
			<div class="grid gap-4">
				{#each shows as show (show.key)}
					<div class="flex gap-4">
						<div class="w-18 shrink-0 overflow-hidden rounded-sm bg-art"><Cover cover={defaultCover(show.key)} kind="thumbnail" still /></div>
						<div class="min-w-0">
							<p class="m-0 font-semibold">{show.title}</p>
							<p class="m-0 text-small text-muted">{show.where}</p>
						</div>
					</div>
				{/each}
			</div>
			<div class="grid gap-3" class:grid-cols-2={!phone}>
				<div class="card grid gap-0.5 rounded-lg p-4"><span class="font-semibold">Back room, November</span><span class="text-small text-muted">1 hour 12 minutes</span></div>
				<div class="card grid gap-0.5 rounded-lg p-4"><span class="font-semibold">Breaks for Bea</span><span class="text-small text-muted">58 minutes</span></div>
			</div>
		</div>
		<div class="border-t border-line bg-bg px-6 py-5 text-small text-muted">Local Network</div>
	</div>
</div>
