<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import FindDjsSwitch from './FindDjsSwitch.svelte';

	const { Story } = defineMeta({ title: 'Patterns/Find DJs switch', component: FindDjsSwitch, tags: ['autodocs'] });
</script>

<Story name="Search" args={{ current: '/djs' }} />

<Story name="Match a show" args={{ current: '/match' }} />
