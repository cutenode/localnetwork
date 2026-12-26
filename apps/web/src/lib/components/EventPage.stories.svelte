<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { capabilitiesFor } from '#lib/capabilities.ts';
	import type { EventPageView } from '#lib/events.ts';
	import { EVENT_STATUS } from '#lib/shows.ts';
	import { EVENT_PICTURES } from '#lib/testing/event-pictures.ts';
	import { light } from '#lib/testing/light.ts';
	import { desktop, phone, tablet } from '#lib/testing/viewports.ts';
	import EventPage from './EventPage.svelte';

	/**
	 * An event's page, built in place: as a visitor sees it while it waits for the venue and once it's confirmed,
	 * with its images, cancelled, from another year (its night with its year), private with its link for its people, in edit mode, asking how its times move to another clock, and
	 * empty as it's made, on its own time zone; and its Going and Interested, answered, signed out, and asking a session
	 * from before RSVPs to sign in again. Each at 1280px in the dark palette and at 390px in the light one, and that last
	 * at a tablet's 834px too, where its notice goes under the title.
	 */
	const { Story } = defineMeta({
		title: 'Pages/Event',
		component: EventPage,
		parameters: { layout: 'fullscreen' }
	});

	const party = { name: 'Night Shift', href: '/party/3lzparty/night-shift' };

	/** Stands in for the app's navigation, its form sending and its leave guard, which a story doesn't have. */
	const harness = {
		url: new URL('https://localnetwork.test/party/3lzparty/3mwinter/winter-opening'),
		viewer: { did: 'did:plc:neon' },
		navigate: async () => {},
		guardNavigation: () => {},
		enhance: () => ({ destroy: () => {} }),
		version: 'bafyreiopened',
		party
	};

	const event: EventPageView = {
		name: 'Winter Opening',
		description: 'The back room opens for the winter. Residents all night, one guest from Leipzig.\nDoors at eleven, no list.',
		startsAt: '2026-12-05T23:00:00+01:00',
		endsAt: '2026-12-06T06:00:00+01:00',
		tickets: 'https://tickets.example/winter',
		status: EVENT_STATUS.scheduled,
		rkey: '3mwinter',
		audience: 'public',
		venue: { space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3tresor', skey: '3tresor', name: 'Tresor', locality: 'Berlin', country: 'DE' },
		timeZone: 'Europe/Berlin',
		confirmed: false,
		neverConfirmed: false,
		lineup: [
			{ name: 'Crew', href: null, value: '/act/3crew/crew', start: '23:00', end: '02:00' },
			{ name: '@neon.test', href: '/@neon.test', value: 'neon.test', start: '02:00', end: '04:00' },
			{ name: '@sam.test', href: '/@sam.test', value: 'sam.test', start: '04:00' }
		],
		media: []
	};

	const owner = {
		...harness,
		subject: { kind: 'event' as const, uri: 'at:space/did:plc:root/party/did:plc:root/computer.localnetwork.event/3mwinter' },
		can: capabilitiesFor('party', 'host'),
		role: 'owner' as const
	};

	const waiting = { ...harness, event, status: 'listed' as const };

	const confirmed = { ...harness, event: { ...event, confirmed: true }, status: 'listed' as const };

	/** Confirmed, with a host's flyer, header and decorative thumbnail, each whole at its own shape. */
	const pictured = { ...confirmed, event: { ...confirmed.event, media: EVENT_PICTURES } };

	/** Last year's, whose night carries its year. */
	const lastYear = { ...harness, event: { ...event, startsAt: '2025-12-05T23:00:00+01:00', endsAt: '2025-12-06T06:00:00+01:00', confirmed: true }, status: 'listed' as const };

	/** Its night ended while it waited for the venue, as its people see it. */
	const never = { ...owner, event: { ...event, startsAt: '2026-11-07T23:00:00+01:00', endsAt: '2026-11-08T06:00:00+01:00', neverConfirmed: true }, status: 'listed' as const };

	const cancelled = { ...harness, event: { ...event, status: EVENT_STATUS.cancelled }, status: 'listed' as const };

	const privateEvent = {
		...owner,
		event: { ...event, audience: 'private' as const, confirmed: true },
		status: 'private' as const,
		link: 'https://localnetwork.test/party/3lzparty/3mwinter/winter-opening?t=b64tokenb64tokenb64token'
	};

	/** A few of the time zones the server sends while editing. */
	const timeZones = ['UTC', 'Europe/Berlin', 'Europe/London', 'America/New_York'];

	const editing = { ...owner, timeZones, event, status: 'listed' as const, editing: true };

	/** A draft whose times were on London's clock, asked how they move once the venue in Berlin is picked. */
	const asked = {
		...editing,
		status: 'draft' as const,
		form: {
			error: 'Pick which times to keep',
			reauth: false,
			field: { name: 'zoneChange', row: 0 },
			choice: {
				name: 'zoneChange',
				question: 'The venue is in Europe/Berlin. Keep 23:00 on its clock (23:00 Berlin), or keep the same moment (00:00 Berlin the next day)?',
				options: [
					{ value: 'clock', label: 'Keep 23:00 on its clock' },
					{ value: 'instant', label: 'Keep the same moment' }
				]
			}
		}
	};

	const rsvp = { going: 48, interested: 112, answer: 'going' as const };

	const answered = { ...harness, event: { ...event, confirmed: true }, rsvp, status: 'listed' as const };

	const signedOut = { ...harness, viewer: null, event, rsvp: { ...rsvp, answer: null }, status: 'listed' as const };

	/** A session from before the app wrote RSVPs, whose answer came back refused without scripts. */
	const reauth = {
		...answered,
		rsvp: { ...rsvp, answer: null },
		form: { error: "Sign in again to say you're going", reauth: true, values: { answer: 'going' } }
	};

	const made = { ...owner, timeZone: 'Europe/London', timeZones, status: 'draft' as const, editing: true, version: '' };

	const shows = (text: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getByText(text)).toBeInTheDocument();
	};

	/** The notice goes under the title when they don't fit side by side, so the title keeps the width it needs. */
	const titleFits = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const title = within(canvasElement).getByRole('heading', { level: 1, name: 'Winter Opening' });

		await expect(within(canvasElement).getByText('Sign in again')).toBeInTheDocument();
		await expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
	};
</script>

<Story name="Waiting for the venue" args={waiting} globals={desktop} tags={['desktop-only']} play={shows('Waiting for the venue')} />

<Story name="Waiting for the venue, phone, light" args={waiting} globals={phone} beforeEach={light} play={shows('Waiting for the venue')} />

<Story name="Confirmed" args={confirmed} globals={desktop} tags={['desktop-only']} play={shows('Confirmed')} />

<Story name="Confirmed, phone, light" args={confirmed} globals={phone} beforeEach={light} play={shows('Confirmed')} />

<Story name="With images" args={pictured} globals={desktop} tags={['desktop-only']} play={shows('Images')} />

<Story name="With images, phone, light" args={pictured} globals={phone} beforeEach={light} play={shows('Images')} />

<Story name="From another year" args={lastYear} globals={desktop} tags={['desktop-only']} play={shows('Fri 5 Dec 2025')} />

<Story name="From another year, phone, light" args={lastYear} globals={phone} beforeEach={light} play={shows('Fri 5 Dec 2025')} />

<Story name="Never confirmed" args={never} globals={desktop} tags={['desktop-only']} play={shows('Never confirmed')} />

<Story name="Never confirmed, phone, light" args={never} globals={phone} beforeEach={light} play={shows('Never confirmed')} />

<Story name="Cancelled" args={cancelled} globals={desktop} tags={['desktop-only']} play={shows('Cancelled')} />

<Story name="Cancelled, phone, light" args={cancelled} globals={phone} beforeEach={light} play={shows('Cancelled')} />

<Story name="Private, with its link" args={privateEvent} globals={desktop} tags={['desktop-only']} play={shows('Private link')} />

<Story name="Private, with its link, phone, light" args={privateEvent} globals={phone} beforeEach={light} play={shows('Private link')} />

<Story name="Going and Interested" args={answered} globals={desktop} tags={['desktop-only']} play={shows('Going')} />

<Story name="Going and Interested, phone, light" args={answered} globals={phone} beforeEach={light} play={shows('Going')} />

<Story name="Going and Interested, signed out" args={signedOut} globals={desktop} tags={['desktop-only']} play={shows('Interested')} />

<Story name="Going and Interested, signed out, phone, light" args={signedOut} globals={phone} beforeEach={light} play={shows('Interested')} />

<Story name="Asks to sign in again to answer" args={reauth} globals={desktop} tags={['desktop-only']} play={shows('Sign in again')} />

<Story name="Asks to sign in again to answer, phone, light" args={reauth} globals={phone} beforeEach={light} play={shows('Sign in again')} />

<Story name="Asks to sign in again to answer, tablet" args={reauth} globals={tablet} tags={['desktop-only']} play={titleFits} />

<Story name="Edit" args={editing} globals={desktop} tags={['desktop-only']} play={shows('Add to lineup')} />

<Story name="Edit, phone, light" args={editing} globals={phone} beforeEach={light} play={shows('Add to lineup')} />

<Story name="Asks how the times move" args={asked} globals={desktop} tags={['desktop-only']} play={shows('Keep the same moment')} />

<Story name="Asks how the times move, phone, light" args={asked} globals={phone} beforeEach={light} play={shows('Keep the same moment')} />

<Story name="New event, draft" args={made} globals={desktop} tags={['desktop-only']} play={shows("This is a draft. Only the party's people can see it.")} />

<Story name="New event, draft, phone, light" args={made} globals={phone} beforeEach={light} play={shows("This is a draft. Only the party's people can see it.")} />
