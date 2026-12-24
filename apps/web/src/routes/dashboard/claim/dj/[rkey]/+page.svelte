<script lang="ts">
	import { BadgeCheck } from '@lucide/svelte';
	import ClaimFields from '#lib/components/ClaimFields.svelte';
	import FormMessage from '#lib/components/FormMessage.svelte';
	import { formFields } from '#lib/form-fields.svelte.ts';
	import { claimTerms } from '#lib/requests.ts';
	import { LINK_KINDS, labelFor } from '#lib/taxonomy/options.ts';
	import SectionHeader from '@localnetwork/ui/SectionHeader.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	/** Why Keytrace found nothing, which shows beside its button rather than on the claim form. */
	const keytraceError = $derived(form && 'keytraceError' in form ? form.keytraceError : null);

	const claimForm = $derived(form && 'values' in form ? form : null);

	const values = $derived(claimForm?.values ?? {});

	const fields = $derived(formFields(values));

	const terms = $derived(claimTerms({ performer: data.dj.uri }));

	const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
</script>

<svelte:head><title>Claim {data.dj.name} · Local Network</title></svelte:head>

<div class="flex max-w-2xl flex-col gap-8">
	<SectionHeader level={1} title="Claim {data.dj.name}" lede="Their lineups move to your profile once you show it's you." />
	{#if data.dj.links.length}
		<form method="POST" action="?/keytrace" class="card flex flex-col gap-4 p-5 sm:p-6">
			<div class="flex flex-col gap-1.5">
				<h2 class="m-0 flex items-center gap-2 text-emphasis font-semibold"><BadgeCheck aria-hidden="true" class="size-5 text-good" />Prove it with Keytrace</h2>
				<p class="m-0 text-small text-fg-soft">
					Prove one of these on <a class="link" href="https://keytrace.dev" rel="noopener noreferrer" target="_blank">Keytrace</a> with this account, then check. It's yours right away.
				</p>
			</div>
			<ul class="m-0 flex list-none flex-col gap-1 p-0 text-small">
				{#each data.dj.links as link (link.url)}
					<li class="flex min-w-0 gap-2"><span class="shrink-0 text-muted">{labelFor(LINK_KINDS, link.kind)}</span><span class="truncate text-fg">{shortUrl(link.url)}</span></li>
				{/each}
			</ul>
			{#if keytraceError}<FormMessage form={{ error: keytraceError }} />{/if}
			<button class="btn-secondary self-start">Check my Keytrace proofs</button>
		</form>
	{/if}
	<form method="POST" action="?/claim" class="card flex flex-col gap-5 p-5 sm:p-6">
		<div class="flex flex-col gap-1.5">
			<h2 class="m-0 text-emphasis font-semibold">Ask a moderator</h2>
			<p class="m-0 text-small text-fg-soft">A moderator checks your proof and gives you the page.</p>
		</div>
		<FormMessage form={claimForm} />
		<ClaimFields {values} claimant={data.claimant} {terms} />
		<div>
			<label class="label" for="message">Anything else? <span class="font-normal text-fg-subtle">(optional)</span></label>
			<textarea id="message" name="message" class="input min-h-24" maxlength="2000" bind:value={fields.message}></textarea>
		</div>
		<div class="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
			<a href={data.dj.path} class="btn-ghost">Cancel</a>
			<button class="btn-primary">Submit claim</button>
		</div>
	</form>
</div>
