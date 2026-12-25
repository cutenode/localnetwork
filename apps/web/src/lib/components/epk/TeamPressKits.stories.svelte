<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import type { EpkDashboard } from '#lib/epk.ts';
	import { light } from '#lib/testing/light.ts';
	import { neonKit, PROMOTER, waitingOn } from '#lib/testing/press-kits.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import TeamPressKits from './TeamPressKits.svelte';

	/**
	 * A DJ's press kits on the dashboard: someone waiting, two press kits, and none yet. 1280px dark and 390px light.
	 */
	const { Story } = defineMeta({ title: 'Press kits/Team', component: TeamPressKits, tags: ['autodocs'] });

	const dashboard: EpkDashboard = { kits: [{ epk: neonKit('3kclubs', 'Clubs'), drafts: [] }, { epk: neonKit('3kfest', 'Festivals'), drafts: [] }], drafts: [] };

	const neon = {
		name: 'Neon Tide',
		href: '/@neon.test',
		viewerDid: 'did:plc:neon',
		dashboard: Promise.resolve(dashboard),
		waiting: Promise.resolve([waitingOn('3kclubs', 'Clubs', PROMOTER)])
	};

	const none = {
		...neon,
		dashboard: Promise.resolve({ kits: [], drafts: [] }),
		waiting: Promise.resolve([])
	};
</script>

<Story name="A DJ's" args={neon} globals={desktop} tags={['desktop-only']} />

<Story name="A DJ's, phone, light" args={neon} globals={phone} beforeEach={light} />

<Story name="None yet" args={none} globals={desktop} tags={['desktop-only']} />

<Story name="None yet, phone, light" args={none} globals={phone} beforeEach={light} />
