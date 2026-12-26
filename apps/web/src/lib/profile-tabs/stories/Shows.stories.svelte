<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { light } from '#lib/testing/light.ts';
	import { NEON } from '#lib/testing/profiles.ts';
	import { djLink, showOf } from '#lib/testing/shows.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import Shows from '../Shows.svelte';
	import { neon } from './fixtures.ts';

	/** The Shows tab's panel on its own: a performer's next shows, without their name on each. 1280px dark and 390px light. */
	const { Story } = defineMeta({ title: 'Profile tabs/Shows', component: Shows, tags: ['autodocs'] });

	const performer = djLink(NEON, 'neon.test', 'Neon');

	const data = {
		profile: neon,
		sets: undefined,
		dj: [],
		shows: [showOf('3kshow1', performer), showOf('3kshow2', performer, { name: 'Halle Nord all night', startsAt: '2026-12-05T23:00:00+01:00' })]
	};
</script>

<Story name="Shows" args={{ data }} globals={desktop} tags={['desktop-only']} />

<Story name="Shows, phone, light" args={{ data }} globals={phone} beforeEach={light} />
