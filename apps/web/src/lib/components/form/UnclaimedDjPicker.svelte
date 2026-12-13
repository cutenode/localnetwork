<script module lang="ts">
	import type { AddUnclaimedDjResponse, UnclaimedDjOption, UnclaimedDjsResponse } from '#lib/unclaimed-djs.ts';

	/** Unclaimed DJs by name and by any of `links`. An error response, like the rate limit's 429, finds nothing. */
	async function searchDjs(query: string, links: string[], signal?: AbortSignal): Promise<UnclaimedDjOption[]> {
		const params = new URLSearchParams({ q: query });

		for (const link of links) params.append('link', link);
		const response = await fetch(`/api/unclaimed-djs?${params}`, { signal });

		if (!response.ok) return [];

		// SAFETY: /api/unclaimed-djs is this app's own endpoint (src/routes/api/unclaimed-djs/+server.ts), and every body it sends `satisfies UnclaimedDjsResponse`.
		return ((await response.json()) as UnclaimedDjsResponse).djs;
	}

	/** Adds a DJ to the party's lineups, or finds the one a link already names. */
	async function addDj(party: string, name: string, links: string[]): Promise<AddUnclaimedDjResponse> {
		const response = await fetch('/api/unclaimed-djs', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ party, name, links })
		});

		// SAFETY: as above; an add answers `satisfies AddUnclaimedDjResponse`, whatever its status.
		return (await response.json()) as AddUnclaimedDjResponse;
	}
</script>

<script lang="ts">
	import { Search } from '@lucide/svelte';
	import { Combobox } from '#lib/combobox.page-only.svelte.ts';
	import ComboboxOptions from '../ComboboxOptions.svelte';
	import FormMessage from '../FormMessage.svelte';

	/**
	 * Adds a DJ who isn't on Local Network to a lineup, with as little typing as possible: as the host types a name it
	 * suggests DJs other lineups already added, and once they paste a link it says whose it is, so one pick brings that
	 * DJ and their links along. Adding someone new writes them for the party (`party`, its space), and the server gives
	 * back the DJ a link already names instead of a copy. `onpick` takes the DJ; `oncancel` closes it.
	 */
	let {
		party,
		onpick,
		oncancel
	}: { party: string; onpick: (dj: UnclaimedDjOption) => void; oncancel: () => void } = $props();

	const id = $props.id();

	let name = $state('');

	let linkText = $state('');

	/** The DJ the links already name, from the last check. */
	let known = $state<UnclaimedDjOption | null>(null);

	let saving = $state(false);

	let error = $state('');

	const links = $derived(linkText.split(/\s+/).filter(Boolean));

	/** Where a DJ is found, to tell two of the same name apart: their first link's host and path. */
	const where = (dj: UnclaimedDjOption) => dj.links[0]?.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') ?? 'No links';

	const djs = new Combobox<UnclaimedDjOption>((query, signal) => searchDjs(query, [], signal), (dj) => onpick(dj), 250);

	async function checkLinks() {
		if (!links.length) {
			known = null;

			return;
		}

		known = (await searchDjs('', links).catch(() => []))[0] ?? null;
	}

	async function add() {
		saving = true;
		error = '';

		try {
			const added = await addDj(party, name, links);

			if ('error' in added) {
				error = added.error;

				return;
			}

			onpick(added.dj);
		} catch {
			error = "Couldn't add them. Check your connection and try again.";
		} finally {
			saving = false;
		}
	}
</script>

<fieldset class="flex flex-col gap-3 rounded-lg border border-line p-3">
	<legend class="px-1 text-small font-medium text-fg">Someone not on Local Network</legend>
	<div class="relative">
		<label class="label" for="{id}-name">Name</label>
		<div class="relative">
			<Search aria-hidden="true" class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-subtle" />
			<input
				id="{id}-name"
				class="input pl-9"
				role="combobox"
				aria-autocomplete="list"
				aria-expanded={djs.open}
				aria-controls="{id}-djs"
				aria-activedescendant={djs.open && djs.active >= 0 ? `${id}-djs-${djs.active}` : undefined}
				bind:value={name}
				oninput={() => djs.search(name)}
				onkeydown={djs.onkeydown}
				onblur={djs.close}
				maxlength="64"
				autocomplete="off"
			/>
			<ComboboxOptions combobox={djs} id="{id}-djs" label="DJs on other lineups" noun="DJ" text={(dj) => dj.name} detail={where} key={(dj) => dj.uri} />
		</div>
		<p class="hint">Pick them if another lineup has them already.</p>
	</div>
	<div>
		<label class="label" for="{id}-links">Links <span class="font-normal text-fg-subtle">(optional)</span></label>
		<textarea id="{id}-links" class="input min-h-20" bind:value={linkText} onblur={checkLinks} placeholder="soundcloud.com/their-name" aria-describedby="{id}-links-hint"></textarea>
		<p id="{id}-links-hint" class="hint">One per line. Their SoundCloud, Instagram or site helps them claim it later.</p>
	</div>
	{#if known}
		<div role="status" class="notice notice-info flex flex-wrap items-center justify-between gap-2">
			<span>That link is {known.name}'s.</span>
			<button type="button" class="btn-secondary btn-sm" onclick={() => known && onpick(known)}>Use {known.name}</button>
		</div>
	{/if}
	<FormMessage form={{ error }} />
	<div class="flex flex-wrap gap-2">
		<button type="button" class="btn-primary btn-sm" onclick={add} disabled={saving || !name.trim()}>{saving ? 'Adding…' : 'Add to lineup'}</button>
		<button type="button" class="btn-ghost btn-sm" onclick={oncancel} disabled={saving}>Cancel</button>
	</div>
</fieldset>
