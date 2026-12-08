<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { phone } from '#lib/testing/viewports.ts';
	import type { StrayMember } from '#lib/types.ts';
	import StrayMembers from './StrayMembers.svelte';

	const { Story } = defineMeta({ title: 'Staff/Stray members', component: StrayMembers, tags: ['autodocs'] });

	const strays: StrayMember[] = [
		{ did: 'did:plc:mod7xq2kp4wz9d3c6bnhv5fe', handle: 'mod.test', spaces: ['audit', 'industry'] },
		{ did: 'did:plc:pat3hk8sz5qw2n7vdc4xm6jr', handle: null, spaces: ['audit', 'moderation', 'staff', 'industry'] }
	];
</script>

<Story name="Removals still going through" args={{ strays }} />

<Story name="Removals on a phone" args={{ strays }} globals={phone} />

<!-- With nobody left over it draws nothing, so a frame shows that empty result and gives its screenshot something to
     hold. -->
<Story name="Nobody left over" args={{ strays: [] }}>
	{#snippet template(args)}<div class="min-h-16 border border-dashed border-line"><StrayMembers {...args} /></div>{/snippet}
</Story>

<Story name="Couldn't check" args={{ strays: null }} />
