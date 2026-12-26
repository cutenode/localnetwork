<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { EVENT_STATUS } from '#lib/shows.ts';
	import { light } from '#lib/testing/light.ts';
	import { listedEvent } from '#lib/testing/listed-events.ts';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import VenuePage from './+page.svelte';
	import type { PageData } from './$types';

	/**
	 * A venue's page: where it is, and its upcoming events, waiting for the venue until it confirms them. With events and
	 * dashboard links, with none, with a party's events left out because they can't be read right now, and without
	 * coordinates, each at 1280px in the dark palette and at 390px in the light
	 * one, and crediting OpenStreetMap, Foursquare and GeoNames for its fields at both widths in both palettes.
	 */
	const { Story } = defineMeta({
		title: 'Pages/Venue',
		parameters: { layout: 'fullscreen' }
	});

	const venue: PageData['venue'] = {
		name: 'Tresor',
		address: { country: 'DE', locality: 'Berlin', street: 'Köpenicker Str. 70' },
		geo: { latitude: '52.51', longitude: '13.42' }
	};

	const events = [
		listedEvent('3mwinter'),
		listedEvent('3mlong', { name: 'Closing Party With a Very Long Name That Runs On Past the Edge of the Card', startsAt: '2026-12-12T22:00:00+01:00', endsAt: undefined, confirmed: true }),
		listedEvent('3mnew', { name: 'New Year', startsAt: '2026-12-31T23:00:00+01:00', status: EVENT_STATUS.rescheduled, confirmed: true }),
		listedEvent('3mgone', { name: 'Called Off', startsAt: '2027-01-09T23:00:00+01:00', status: EVENT_STATUS.cancelled })
	];

	const dashboard = [
		{ label: 'Events to confirm', href: '/dashboard/venues/3tresor/events' },
		{ label: 'Settings', href: '/dashboard/venues/3tresor/settings' }
	];

	const base = { viewer: null, pendingRequests: 0, meta: PAGE_META, venue, credits: [], events, unreadable: { names: [], others: 0 }, dashboard: [] };

	const params = { key: '3tresor', name: 'tresor' };

	const unreadable = "Events from Warehouse can't be read right now. Try again in a few minutes.";

	const credits: PageData['credits'] = ['osm', 'fsq', 'geonames'];

	const shows = (text: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getAllByText(text)[0]).toBeInTheDocument();
	};
</script>

<Story name="With events" asChild globals={desktop} tags={['desktop-only']} play={shows('Waiting for the venue')}><VenuePage data={{ ...base, dashboard }} {params} form={null} /></Story>

<Story name="With events, phone, light" asChild globals={phone} beforeEach={light} play={shows('Waiting for the venue')}><VenuePage data={{ ...base, dashboard }} {params} form={null} /></Story>

<Story name="No events" asChild globals={desktop} tags={['desktop-only']} play={shows('No upcoming events here yet.')}><VenuePage data={{ ...base, events: [] }} {params} form={null} /></Story>

<Story name="No events, phone, light" asChild globals={phone} beforeEach={light} play={shows('No upcoming events here yet.')}><VenuePage data={{ ...base, events: [] }} {params} form={null} /></Story>

<Story name="Some events unreadable" asChild globals={desktop} tags={['desktop-only']} play={shows(unreadable)}><VenuePage data={{ ...base, unreadable: { names: ['Warehouse'], others: 0 } }} {params} form={null} /></Story>

<Story name="Some events unreadable, phone, light" asChild globals={phone} beforeEach={light} play={shows(unreadable)}><VenuePage data={{ ...base, events: [], unreadable: { names: ['Warehouse'], others: 0 } }} {params} form={null} /></Story>

<Story name="No coordinates" asChild globals={desktop} tags={['desktop-only']} play={shows('Köpenicker Str. 70, Berlin, DE')}><VenuePage data={{ ...base, venue: { ...venue, geo: null } }} {params} form={null} /></Story>

<Story name="No coordinates, phone, light" asChild globals={phone} beforeEach={light} play={shows('Köpenicker Str. 70, Berlin, DE')}><VenuePage data={{ ...base, venue: { ...venue, geo: null } }} {params} form={null} /></Story>

<Story name="Credits its datasets" asChild globals={desktop} tags={['desktop-only']} play={shows('OpenStreetMap contributors')}><VenuePage data={{ ...base, credits }} {params} form={null} /></Story>

<Story name="Credits its datasets, light" asChild globals={desktop} tags={['desktop-only']} beforeEach={light} play={shows('OpenStreetMap contributors')}><VenuePage data={{ ...base, credits }} {params} form={null} /></Story>

<Story name="Credits its datasets, phone" asChild globals={phone} play={shows('OpenStreetMap contributors')}><VenuePage data={{ ...base, credits }} {params} form={null} /></Story>

<Story name="Credits its datasets, phone, light" asChild globals={phone} beforeEach={light} play={shows('OpenStreetMap contributors')}><VenuePage data={{ ...base, credits }} {params} form={null} /></Story>
