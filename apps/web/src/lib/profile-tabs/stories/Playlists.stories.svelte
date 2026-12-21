<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import Playlists from '../Playlists.svelte';
	import { dj, neon } from './fixtures.ts';

	/** The Playlists tab's panel on its own; Patterns/Profile tabs draws it among the others. */
	const { Story } = defineMeta({ title: 'Profile tabs/Playlists', component: Playlists, tags: ['autodocs'] });

	const data = { profile: neon, sets: undefined, dj };
</script>

<Story name="Playlists" args={{ data }} />

<Story name="Phone" args={{ data }} globals={phone} />
