import { describe, expect, it } from 'vitest';
import type { EventPageView } from '#lib/events.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import { eventCard } from './event-card';

const entry = (name: string, value = name) => ({ name, href: null, value });

const event: Pick<EventPageView, 'name' | 'startsAt' | 'status' | 'venue' | 'lineup'> = {
	name: 'Winter Opening',
	startsAt: '2026-12-05T23:00:00+01:00',
	status: EVENT_STATUS.scheduled,
	venue: { space: 'at://did:plc:root/space/3lfv', skey: '3lfv', name: 'Tresor', locality: 'Berlin', country: 'DE' },
	lineup: [entry('Crew'), entry('Someone no longer here', ''), entry('@dj.test')]
};

describe("an event's card", () => {
	it('names its party, night, place and lineup, leaving off whoever has left the site', () => {
		expect(eventCard('Night Shift', event)?.props).toEqual({
			name: 'Winter Opening',
			party: 'Night Shift',
			night: 'Sat 5 Dec',
			place: 'Tresor, Berlin',
			cancelled: false,
			lineup: ['Crew', '@dj.test']
		});
	});

	it('says when it is cancelled, and names a venue without a city by itself', () => {
		const venue = { space: 'at://did:plc:root/space/3lfv', skey: '3lfv', name: 'Tresor', country: 'DE' };

		expect(eventCard('Night Shift', { ...event, venue, status: EVENT_STATUS.cancelled })?.props).toMatchObject({
			place: 'Tresor',
			cancelled: true
		});
		expect(eventCard('Night Shift', { ...event, venue: null })?.props.place).toBeNull();
	});

	it('moves to a new version when its lineup changes, and has no card without a night', () => {
		const { version } = eventCard('Night Shift', event)!;

		expect(eventCard('Night Shift', { ...event, lineup: [entry('Crew')] })?.version).not.toBe(version);
		expect(eventCard('Night Shift', { ...event, startsAt: undefined })).toBeNull();
	});
});
