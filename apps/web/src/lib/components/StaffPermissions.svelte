<script lang="ts">
	import { enhance } from '$app/forms';
	import { formFields } from '#lib/form-fields.svelte.ts';
	import type { StaffPermission, StaffMember } from '#lib/types.ts';

	/** What a moderator can manage beyond their role. Admins hold it all, so they get no form. */
	let { member }: { member: StaffMember } = $props();

	const fields = $derived(formFields({ permissions: member.permissions }));

	const OFFERED: { permission: StaffPermission; label: string }[] = [
		{ permission: 'flags', label: 'Flags' },
		{ permission: 'flagGroups', label: 'Flag groups' }
	];
</script>

<form method="POST" action="?/permissions" class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1" use:enhance={() => ({ update }) => update({ reset: false })}>
	<input type="hidden" name="did" value={member.did} />
	{#each OFFERED as { permission, label } (permission)}
		<label class="flex items-center gap-1.5 text-label text-muted"><input type="checkbox" class="checkbox" name="permissions" value={permission} bind:group={fields.permissions} />{label}</label>
	{/each}
	<button class="btn-secondary btn-sm">Save</button>
</form>
