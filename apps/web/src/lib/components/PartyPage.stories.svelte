<script module lang="ts">
	import { ADDRESS } from '#lib/places.ts';
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { capabilitiesFor } from '#lib/capabilities.ts';
	import { EVENT_STATUS } from '#lib/shows.ts';
	import { light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import PartyPage from './PartyPage.svelte';

	/**
	 * A party's page, built in place: as everyone sees it, with only a name, with its events unreadable, in edit mode,
	 * and empty as a party is started. Each at 1280px in the dark palette and at 390px in the light one.
	 */
	const { Story } = defineMeta({
		title: 'Pages/Party',
		component: PartyPage,
		parameters: { layout: 'fullscreen' }
	});

	/** Stands in for the app's navigation, its form sending and its leave guard, which a story doesn't have. */
	const harness = {
		url: new URL('https://localnetwork.test/party/3lzparty/night-shift'),
		viewer: { did: 'did:plc:neon' },
		navigate: async () => {},
		guardNavigation: () => {},
		enhance: () => ({ destroy: () => {} }),
		geocoder: false,
		version: 'bafyreiopened'
	};

	const party = {
		basics: {
			name: 'Night Shift',
			bio: 'Techno on Thursdays, in the back room until six.\nResidents, one guest a month, no list.',
			location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' },
			links: [
				{ kind: 'website', url: 'https://nightshift.example' },
				{ kind: 'soundcloud', url: 'https://soundcloud.com/nightshift' }
			]
		},
		avatarUrl: null
	};

	const people = [
		{ did: 'did:plc:neon', handle: 'neon.test', role: 'host' },
		{ did: 'did:plc:sam', handle: 'sam.test', role: 'cohost' }
	];

	const owner = {
		...harness,
		subject: { kind: 'party' as const, uri: 'at:space/did:plc:root/party' },
		can: capabilitiesFor('party', 'host'),
		role: 'owner' as const,
		newEventHref: '/party/3lzparty/new'
	};

	/** Its next nights as its people see them: one never confirmed, a public one, a private one and a draft without a date yet. */
	const events = [
		{ rkey: '3mautumn', href: '/party/3lzparty/3mautumn/autumn-closing', name: 'Autumn Closing', startsAt: '2026-11-07T23:00:00+01:00', status: EVENT_STATUS.scheduled, venue: 'Tresor', draft: false, private: false, neverConfirmed: true },
		{ rkey: '3mwinter', href: '/party/3lzparty/3mwinter/winter-opening', name: 'Winter Opening', startsAt: '2026-12-05T23:00:00+01:00', status: EVENT_STATUS.scheduled, venue: 'Tresor', draft: false, private: false, neverConfirmed: false },
		{ rkey: '3mback', href: '/party/3lzparty/3mback/back-room', name: 'Back Room', startsAt: '2026-12-12T23:00:00+01:00', status: EVENT_STATUS.scheduled, venue: 'Tresor', draft: false, private: true, neverConfirmed: false },
		{ rkey: '3mspring', href: '/party/3lzparty/3mspring/spring', name: 'Spring Opening', status: EVENT_STATUS.scheduled, venue: null, draft: true, private: false, neverConfirmed: false }
	];

	const view = { ...owner, party, people, events, status: 'listed' as const };

	/** Its events can't be read right now, as while its space's host is down or group reads are paused. */
	const unreadable = { ...view, events: null };

	const empty = { ...harness, party: { basics: { name: 'Night Shift' }, avatarUrl: null }, status: 'unlisted' as const };

	const editing = { ...view, editing: true };

	const started = { ...owner, newEventHref: null, editing: true, status: 'draft' as const, version: '' };

	const shows = (text: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getByText(text)).toBeInTheDocument();
	};
</script>

<Story name="View" args={view} globals={desktop} tags={['desktop-only']} play={shows('Winter Opening')} />

<Story name="View, phone, light" args={view} globals={phone} beforeEach={light} play={shows('Hosted by')} />

<Story name="Empty party" args={empty} globals={desktop} tags={['desktop-only']} play={shows('Night Shift')} />

<Story name="Empty party, phone, light" args={empty} globals={phone} beforeEach={light} play={shows('Night Shift')} />

<Story name="Events unavailable" args={unreadable} globals={desktop} tags={['desktop-only']} play={shows("Its events can't be read right now. Try again in a few minutes.")} />

<Story name="Events unavailable, phone, light" args={unreadable} globals={phone} beforeEach={light} play={shows("Its events can't be read right now. Try again in a few minutes.")} />

<Story name="Edit" args={editing} globals={desktop} tags={['desktop-only']} play={shows('Upcoming events')} />

<Story name="Edit, phone, light" args={editing} globals={phone} beforeEach={light} play={shows('Upcoming events')} />

<Story name="New party, draft" args={started} globals={desktop} tags={['desktop-only']} play={shows('This is a draft. Only its people can see it.')} />

<Story name="New party, draft, phone, light" args={started} globals={phone} beforeEach={light} play={shows('This is a draft. Only its people can see it.')} />
