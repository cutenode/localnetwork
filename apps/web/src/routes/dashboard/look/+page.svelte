<script lang="ts">
	import EmptyState from '#lib/components/EmptyState.svelte';
	import LookEditor from '#lib/components/look/LookEditor.svelte';
	import SignInAgain from '#lib/components/SignInAgain.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Your look · Local Network</title></svelte:head>

{#if data.editor === 'reauth'}
	<div class="flex max-w-208 flex-col gap-8">
		<h1 class="title-cursor text-page">Your look</h1>
		<SignInAgain did={data.viewer?.did ?? ''} next="/dashboard/look" error="Sign in again to change your look" />
	</div>
{:else if data.editor === null}
	<div class="flex max-w-208 flex-col gap-8">
		<h1 class="title-cursor text-page">Your look</h1>
		<EmptyState title="Set up your profile first" body="A look is for your profile page, so it needs a profile to go on."><a class="btn-primary" href="/@me?edit">Set up your profile</a></EmptyState>
	</div>
{:else}
	<!-- Keyed by the profile's CID, so a publish that went through starts the editor again from what's in use now. -->
	{#key data.editor.profileCid}
		<LookEditor {...data.editor} owner={data.owner} did={data.viewer?.did ?? ''} {form} />
	{/key}
{/if}
