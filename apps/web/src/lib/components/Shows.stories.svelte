<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { EVENT_STATUS, showFormDefaults } from '#lib/shows.ts';
	import { light } from '#lib/testing/light.ts';
	import { listedEvent } from '#lib/testing/listed-events.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import { djLink, showOf } from '#lib/testing/shows.ts';
	import type { ShowEvent, ShowView } from '#lib/types.ts';
	import FollowButton from './FollowButton.page-only.svelte';
	import ShowForm from './ShowForm.svelte';
	import ShowList from './ShowList.svelte';
	import SignInAgain from './SignInAgain.svelte';

	const { Story } = defineMeta({ title: 'Patterns/Show list', component: ShowList, tags: ['autodocs'] });

	const tide = djLink('did:plc:neon', 'neon.test', 'Neon Tide');

	const show = (rkey: string, event: Partial<ShowEvent>, extra: Partial<ShowView> = {}): ShowView => showOf(rkey, extra.performer ?? tide, event, extra);

	const shows = [
		show('a', {}, { distanceKm: 2.4 }),
		show('b', { name: 'Saffron Social on the roof', startsAt: '2026-11-14T15:00:00+01:00', endsAt: '2026-11-14T22:00:00+01:00', venue: 'Klunkerkranich', tickets: undefined }, { performer: djLink('did:plc:saffron', 'saffron.test', 'Saffron Social'), distanceKm: 4.1 }),
		show('c', { name: 'Warehouse all-nighter', startsAt: '2026-11-21T22:00:00+01:00', endsAt: undefined, venue: undefined, location: { city: 'Potsdam', country: 'DE' }, status: EVENT_STATUS.rescheduled }, { distanceKm: 26.3 }),
		show('d', { name: 'Closing party', startsAt: '2026-11-28T23:00:00+01:00', status: EVENT_STATUS.cancelled }, { distanceKm: 2.4 })
	];

	/** The shows with parties' events between them, as the Events list merges them: waiting for the venue, Confirmed, and cancelled. */
	const withEvents = [
		shows[0],
		listedEvent('3mwinter', { startsAt: '2026-11-08T23:00:00+01:00', endsAt: undefined, tickets: 'https://tickets.example/winter', distanceKm: 1.5 }),
		shows[1],
		listedEvent('3mnew', { name: 'New Year Warm-up', startsAt: '2026-11-15T23:00:00+01:00', status: EVENT_STATUS.rescheduled, confirmed: true, distanceKm: 1.5 }),
		shows[2],
		listedEvent('3mgone', { name: 'Called Off', startsAt: '2026-11-22T23:00:00+01:00', status: EVENT_STATUS.cancelled, distanceKm: 1.5 }),
		shows[3]
	];

	/** Nearest first, as a search near a place sorts them, so their nights aren't in order and each says its own. */
	const nearest = [...withEvents].sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));

	const empty = { title: 'Nothing on near Berlin yet', body: 'Try a wider radius, or look everywhere.' };

	const values = {
		...showFormDefaults,
		name: 'Tidal Hours',
		date: '2026-11-07',
		start: '23:00',
		end: '06:00',
		venue: 'Halle Nord',
		city: 'Berlin',
		region: 'Berlin',
		country: 'DE',
		latE6: '52520000',
		lngE6: '13405000',
		tickets: 'https://tickets.example/tidal'
	};
</script>

<Story name="Near a city" args={{ shows, empty }} />

<Story name="Nearest first" args={{ shows: nearest, nearest: true, empty }} />

<Story name="Nearest first on a phone" args={{ shows: nearest, nearest: true, empty }} globals={phone} />

<Story name="Near a city, light" args={{ shows, empty }} beforeEach={light} />

<Story name="Near a city on a phone" args={{ shows, empty }} globals={phone} />

<Story name="With parties' events" args={{ shows: withEvents, empty }} />

<Story name="With parties' events on a phone" args={{ shows: withEvents, empty }} globals={phone} />

<Story name="On a DJ's page, for the DJ" asChild>
	<ShowList shows={shows.slice(0, 2)} performer={tide.uri} editable={(entry) => (entry.did === 'did:plc:neon' ? `/dashboard/shows/${entry.rkey}` : null)} edited={[shows[0].uri]} {empty} />
</Story>

<Story name="Loading" args={{ shows: undefined, rows: 3, empty }} />

<Story name="Nothing on" args={{ shows: [], empty }} />

<Story name="Nothing on, with a next step" asChild>
	<ShowList shows={[]} empty={{ title: 'Nothing coming up from DJs you follow', body: 'Follow DJs on their pages and their shows land here.' }}>
		<a class="btn-secondary btn-sm" href="/djs">Find DJs</a>
	</ShowList>
</Story>

<Story name="Nothing on, just a title" args={{ shows: [], empty: { title: 'No upcoming shows' } }} />

<Story name="Offline" args={{ shows: null, empty, retryHref: '/shows' }} />

<Story name="Offline, nowhere to retry" args={{ shows: null, empty }} />

<Story name="Offline on a phone" args={{ shows: null, empty, retryHref: '/shows' }} globals={phone} />

<Story name="Follow" asChild><FollowButton follow={{ followers: 12, following: false }} /></Story>

<Story name="Following" asChild><FollowButton follow={{ followers: 1, following: true }} /></Story>

<Story name="Follow, loading" asChild><FollowButton follow={undefined} /></Story>

<Story name="Follow, signed out" asChild><FollowButton follow={{ followers: 1204, following: false }} loginHref="/login" /></Story>

<Story name="Follow, offline" asChild><FollowButton follow={null} /></Story>

<Story name="Sign in again" asChild><SignInAgain did="did:plc:neon" next="/@neon.test" error="Sign in again to follow DJs" /></Story>

<Story name="Announce form" asChild><ShowForm values={showFormDefaults} geocoder={false} /></Story>

<Story name="Announce form, from a booking" asChild><ShowForm {values} geocoder={false} /></Story>

<Story name="Announce form, editing" asChild><ShowForm values={{ ...values, cancelled: true }} geocoder={false} editing /></Story>

<Story name="Announce form on a phone" asChild globals={phone}><ShowForm {values} geocoder={false} editing /></Story>
