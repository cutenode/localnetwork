<script lang="ts">
	import { ArrowLeft } from '@lucide/svelte';
	import type { ComponentProps } from 'svelte';
	import { page } from '$app/state';
	import SignInAgain from '#lib/components/SignInAgain.svelte';
	import { type EpkFormValues, kitLinks } from '#lib/epk.ts';
	import EpkEditor from './EpkEditor.svelte';

	/**
	 * A new press kit for a DJ, which the people who manage their press kits start. `href` is the DJ's profile, which
	 * its press kits' links go by.
	 */
	let {
		name,
		href,
		mixesHref,
		values,
		viewerDid,
		form
	}: {
		name: string;
		href: string;
		mixesHref: string;
		values: EpkFormValues;
		viewerDid?: string;
		form?: (ComponentProps<typeof EpkEditor>['form'] & { values?: EpkFormValues }) | null;
	} = $props();

	const links = $derived(kitLinks(href));
</script>

<div class="mx-auto flex w-full max-w-208 flex-col gap-8 px-4 py-10 sm:px-8">
	<a href={links.list} class="menu-link inline-flex w-fit items-center gap-1.5 text-small"><ArrowLeft class="size-4" />Press kits</a>
	<div class="flex flex-col gap-2">
		<p class="m-0 eyebrow text-fg-subtle">{name}</p>
		<h1 class="m-0 text-title font-semibold">New press kit</h1>
		<p class="m-0 max-w-[60ch] text-muted">Make one for each kind of booking. Save a draft, or publish it now.</p>
	</div>
	{#if form?.reauth && form.error && viewerDid}<SignInAgain did={viewerDid} next={page.url.pathname + page.url.search} error={form.error} />{/if}
	<EpkEditor form={form?.error ? form : null} values={form?.values ?? values} photoBase={null} editHref={mixesHref} draft={null} others={[]} published={false} />
</div>
