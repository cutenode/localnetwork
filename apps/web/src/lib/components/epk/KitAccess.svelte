<script lang="ts">
	import { ArrowLeft } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import FormMessage from '#lib/components/FormMessage.svelte';
	import Handle from '#lib/components/Handle.svelte';
	import HandleInput from '#lib/components/HandleInput.svelte';
	import SignInAgain from '#lib/components/SignInAgain.svelte';
	import { AUDIENCE_LABELS, AUDIENCES, type EpkGrantView, type EpkRequestView, type EpkView, presetFor, type RequesterAbout, RULE_LABELS } from '#lib/epk.ts';
	import { formatDate } from '#lib/format.ts';
	import RequesterFacts from './RequesterFacts.svelte';

	/**
	 * Who can see the rest of a press kit, for the people who manage it: the requests waiting for an answer (with what
	 * each asker's own profile says about them), the people let in, adding someone by handle, and the ones declined. Its
	 * rules change in its editor, at `editHref`.
	 */
	let {
		epk,
		name,
		editHref,
		requests,
		grants,
		viewerDid,
		form
	}: {
		epk: EpkView;
		/** Who the press kit is for. */
		name: string;
		editHref: string;
		requests: (EpkRequestView & { about: RequesterAbout })[];
		grants: EpkGrantView[];
		viewerDid?: string;
		/** What the last answer came back with. */
		form?: { error?: string; success?: string; reauth?: boolean; values?: { handle?: string } } | null;
	} = $props();

	const pending = $derived(requests.filter((request) => request.status === 'pending'));

	const declined = $derived(requests.filter((request) => request.status === 'declined'));

	const preset = $derived(presetFor(epk.record.access));

	// Bound, so a handle typed before the page hydrated stays (see formFields).
	let handle = $derived(form?.values?.handle ?? '');

	const VIA = { auto: 'Let in automatically', approved: 'Approved', invited: 'Added by hand' } as const;
</script>

<svelte:head><title>Who can see {epk.record.title} · Local Network</title></svelte:head>

<div class="flex max-w-208 flex-col gap-10">
	<a href={editHref} class="menu-link inline-flex w-fit items-center gap-1.5 text-small"><ArrowLeft class="size-4" />Back to the press kit</a>
	<div class="flex flex-col gap-2">
		<p class="section-title">{name} · {epk.record.title}</p>
		<h1 class="text-title">Who can see the rest</h1>
		<p class="text-muted">
			{preset ? preset.label : 'Your own mix'}.
			<a class="link" href={editHref}>Change the rules</a>
		</p>
		{#if !preset}
			<ul class="flex flex-col gap-1 text-small text-muted">
				{#each AUDIENCES as audience (audience)}<li>{AUDIENCE_LABELS[audience].label}: {RULE_LABELS[epk.record.access[audience]].toLowerCase()}</li>{/each}
			</ul>
		{/if}
	</div>

	{#if form?.reauth && form.error && viewerDid}<SignInAgain did={viewerDid} next={page.url.pathname + page.url.search} error={form.error} />{:else}<FormMessage {form} />{/if}

	<section aria-labelledby="waiting" class="flex flex-col gap-3">
		<h2 id="waiting" class="text-heading">Waiting for an answer</h2>
		{#if pending.length}
			<ul class="flex flex-col">
				{#each pending as request (request.uri)}
					<li class="flex flex-wrap items-start justify-between gap-3 border-t border-line py-4 last:border-b">
						<div class="flex min-w-0 flex-col gap-1">
							<p class="text-small"><Handle account={request.requester} /></p>
							<RequesterFacts about={request.about} />
							{#if request.message}<p class="text-small text-fg-soft">{request.message}</p>{/if}
							<p class="text-caption text-fg-subtle">Asked {formatDate(request.createdAt)}</p>
						</div>
						<form method="POST" class="flex gap-2" use:enhance>
							<input type="hidden" name="request" value={request.uri} />
							<button class="btn-primary btn-sm" formaction="?/approve">Let in</button>
							<button class="btn-ghost btn-sm" formaction="?/decline">Decline</button>
						</form>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-small text-muted">No requests waiting.</p>
		{/if}
	</section>

	<section aria-labelledby="granted" class="flex flex-col gap-3">
		<h2 id="granted" class="text-heading">People with access</h2>
		{#if grants.length}
			<ul class="flex flex-col">
				{#each grants as grant (grant.subject.did)}
					<li class="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 last:border-b">
						<p class="flex flex-col text-small">
							<Handle account={grant.subject} />
							<span class="text-caption text-fg-subtle">{VIA[grant.via]} · {formatDate(grant.createdAt)}</span>
						</p>
						<form method="POST" action="?/revoke" use:enhance>
							<input type="hidden" name="subject" value={grant.subject.did} />
							<button class="btn-ghost btn-sm">Remove</button>
						</form>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-small text-muted">Nobody yet.</p>
		{/if}
		<form method="POST" action="?/invite" class="flex flex-wrap items-end gap-2" use:enhance>
			<HandleInput name="handle" label="Add someone" placeholder="promoter.bsky.social" class="min-w-60 flex-1" bind:value={handle} />
			<button class="btn-secondary">Add</button>
		</form>
	</section>

	{#if declined.length}
		<section aria-labelledby="declined" class="flex flex-col gap-3">
			<h2 id="declined" class="text-emphasis">Declined</h2>
			<ul class="flex flex-col gap-1 text-small text-muted">
				{#each declined as request (request.uri)}<li><Handle account={request.requester} /> · {formatDate(request.decidedAt ?? request.createdAt)}</li>{/each}
			</ul>
		</section>
	{/if}

	<p class="text-caption text-fg-subtle">Anyone who manages {name}'s press kits can answer. Each person let in gets a grant record in this press kit's space and a place on its member list. Removing them deletes both.</p>
</div>
