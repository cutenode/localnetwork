<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { EpkDashboard, EpkViewReceipt } from '#lib/epk.ts';
	import { light } from '#lib/testing/light.ts';
	import { NEON_PERFORMER, neonKit, PROMOTER, waitingOn } from '#lib/testing/press-kits.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import TeamPressKits from './TeamPressKits.svelte';

	/**
	 * A DJ's press kits on the dashboard: someone waiting, two press kits and a view, and none yet. 1280px dark and 390px
	 * light.
	 */
	const { Story } = defineMeta({ title: 'Press kits/Team', component: TeamPressKits, tags: ['autodocs'] });

	const dashboard: EpkDashboard = { kits: [{ epk: neonKit('3kclubs', 'Clubs'), drafts: [] }, { epk: neonKit('3kfest', 'Festivals'), drafts: [] }], drafts: [] };

	const views: EpkViewReceipt[] = [
		{ id: '3kv1', viewer: PROMOTER, epk: { uri: neonKit('3kclubs', 'Clubs').uri, rkey: '3kclubs', title: 'Clubs' }, viewedAt: '2026-10-29T22:15:00Z' }
	];

	const neon = {
		name: 'Neon Tide',
		uri: NEON_PERFORMER,
		href: '/@neon.test',
		viewerDid: 'did:plc:neon',
		dashboard: Promise.resolve(dashboard),
		waiting: Promise.resolve([waitingOn('3kclubs', 'Clubs', PROMOTER)]),
		views: Promise.resolve(views),
		retentionDays: 90
	};

	const none = {
		...neon,
		dashboard: Promise.resolve({ kits: [], drafts: [] }),
		waiting: Promise.resolve([]),
		views: Promise.resolve([])
	};
</script>

<Story name="A DJ's" args={neon} globals={desktop} />

<Story name="A DJ's, phone, light" args={neon} globals={phone} beforeEach={light} />

<Story name="None yet" args={none} globals={desktop} />

<Story name="None yet, phone, light" args={none} globals={phone} beforeEach={light} />
