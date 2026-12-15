import { EVENT_STATUS } from '#lib/shows.ts';
import type { PerformerLink, ShowEvent, ShowView } from '#lib/types.ts';

/** A DJ as links name them, at their profile under `handle`. */
export const djLink = (did: string, handle: string, name: string, avatarUrl: string | null = null): PerformerLink => ({
	uri: `at://${did}/computer.localnetwork.profile/self`,
	kind: 'dj',
	name,
	href: `/@${handle}`,
	avatarUrl
});

/**
 * A show `performer` announced, with key `rkey`, as pages list it: Tidal Hours at Halle Nord in Berlin unless
 * `fields` of its calendar event say otherwise, in the DJ's own repo.
 */
export function showOf(
	rkey: string,
	performer: PerformerLink,
	fields: Partial<ShowEvent> = {},
	extra: Partial<ShowView> = {}
): ShowView {
	const did = performer.uri.split('/')[2];

	const event: ShowEvent = {
		name: 'Tidal Hours',
		startsAt: '2026-11-07T23:00:00+01:00',
		endsAt: '2026-11-08T06:00:00+01:00',
		venue: 'Halle Nord',
		location: { city: 'Berlin', country: 'DE' },
		status: EVENT_STATUS.scheduled,
		tickets: 'https://tickets.example/tidal',
		...fields
	};

	return {
		uri: `at://${did}/computer.localnetwork.show/${rkey}`,
		cid: 'c',
		did,
		rkey,
		performer,
		record: {
			performer: performer.uri,
			event: { uri: `at://${did}/community.lexicon.calendar.event/${rkey}`, cid: 'e' },
			...event,
			createdAt: '2026-10-01T00:00:00Z'
		},
		event,
		...extra
	};
}
