<script lang="ts">
	import EmptyState from './EmptyState.svelte';

	/** What someone without the promoter sections sees instead of a promoter's form: `title` says what it's for. */
	let { title }: { title: string } = $props();
</script>

<EmptyState {title} body="Turn on I put on shows in your profile, then come back.">
	<a class="btn-primary" href="/dashboard/profile#section-promoter">Edit your profile</a>
</EmptyState>
