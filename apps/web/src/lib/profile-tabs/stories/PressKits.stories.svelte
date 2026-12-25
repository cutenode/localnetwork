<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { light } from '#lib/testing/light.ts';
	import { NEON_CARDS } from '#lib/testing/press-kits.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import PressKits from '../PressKits.svelte';
	import { neon } from './fixtures.ts';

	/** The Press kits tab's panel on its own: a performer's published press kits as cards. 1280px dark and 390px light. */
	const { Story } = defineMeta({ title: 'Profile tabs/Press kits', component: PressKits, tags: ['autodocs'] });

	const data = { profile: neon, sets: undefined, dj: [], pressKits: NEON_CARDS };
</script>

<Story name="Press kits" args={{ data }} globals={desktop} tags={['desktop-only']} />

<Story name="Press kits, phone, light" args={{ data }} globals={phone} beforeEach={light} />
