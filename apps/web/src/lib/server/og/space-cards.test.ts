import { describe, expect, it } from 'vitest';
import type { EventSummary, ListedEvent } from '#lib/events.ts';
import { ADDRESS } from '#lib/places.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import { partyCard, venueCard } from './space-cards';

/** An event on a venue's page, put on by `party`. */
const listed = (
	name: string,
	startsAt: string,
	party: string,
	status: string = EVENT_STATUS.scheduled
): ListedEvent => ({
	kind: 'event',
	uri: `at://did:plc:root/computer.localnetwork.event/${name}`,
	href: `/party/3lfp/${name}`,
	name,
	startsAt,
	status,
	party: { name: party, href: '/party/3lfp' },
	venue: { name: 'Tresor', href: '/venue/3lfv/tresor' },
	confirmed: true
});

/** An event on a party's page, as its people see the list: `flags` marks it a draft, private or never confirmed. */
const summary = (name: string, startsAt: string | undefined, flags: Partial<EventSummary> = {}): EventSummary => ({
	rkey: name,
	href: `/party/3lfp/${name}`,
	name,
	startsAt,
	status: EVENT_STATUS.scheduled,
	venue: 'Tresor',
	draft: false,
	private: false,
	neverConfirmed: false,
	...flags
});

const TRESOR = { name: 'Tresor', address: { street: 'Köpenicker Str. 70', locality: 'Berlin', country: 'DE' } };

describe("a venue's card", () => {
	it('shows its address, and its next three nights not cancelled, each with who puts it on', () => {
		const { props } = venueCard(TRESOR, [
			listed('Called off', '2026-12-04T23:00:00+01:00', 'Night Shift', EVENT_STATUS.cancelled),
			listed('Opening', '2026-12-05T23:00:00+01:00', 'Night Shift'),
			listed('Second', '2026-12-12T23:00:00+01:00', 'Tidal Hours', EVENT_STATUS.rescheduled),
			listed('Third', '2026-12-19T23:00:00+01:00', 'Night Shift'),
			listed('Fourth', '2026-12-26T23:00:00+01:00', 'Night Shift')
		]);

		expect(props).toEqual({
			name: 'Tresor',
			kind: 'Venue',
			place: 'Köpenicker Str. 70, Berlin, DE',
			nights: [
				{ night: 'Sat 5 Dec', name: 'Opening', with: 'Night Shift' },
				{ night: 'Sat 12 Dec', name: 'Second', with: 'Tidal Hours' },
				{ night: 'Sat 19 Dec', name: 'Third', with: 'Night Shift' }
			]
		});
	});

	it('moves to a new version when what it shows changes, and keeps it otherwise', () => {
		const events = [listed('Opening', '2026-12-05T23:00:00+01:00', 'Night Shift')];
		const { version } = venueCard(TRESOR, events);

		expect(version).toMatch(/^[0-9a-f]{24}$/);
		expect(venueCard(TRESOR, events).version).toBe(version);
		expect(venueCard(TRESOR, []).version).not.toBe(version);
		expect(venueCard({ ...TRESOR, name: 'Tresor Berlin' }, events).version).not.toBe(version);
	});
});

describe("a party's card", () => {
	const basics = {
		name: 'Night Shift',
		location: { $type: ADDRESS, locality: 'Berlin', region: 'Berlin', country: 'DE' }
	};

	it("lists only the nights anyone may see, with where each is, whoever's page listed them", () => {
		const { props } = partyCard({ basics }, [
			summary('Draft', '2026-12-04T23:00:00+01:00', { draft: true }),
			summary('No date yet', undefined),
			summary('Private', '2026-12-05T23:00:00+01:00', { private: true }),
			summary('Never confirmed', '2026-11-01T23:00:00+01:00', { neverConfirmed: true }),
			summary('Opening', '2026-12-05T23:00:00+01:00', { venue: null }),
			summary('Second', '2026-12-12T23:00:00+01:00')
		]);

		expect(props).toEqual({
			name: 'Night Shift',
			kind: 'Party',
			place: 'Berlin, DE',
			nights: [
				{ night: 'Sat 5 Dec', name: 'Opening', with: null },
				{ night: 'Sat 12 Dec', name: 'Second', with: 'Tresor' }
			]
		});
		expect(partyCard({ basics: { name: 'Nowhere' } }, []).props.place).toBe('');
	});

	it('moves to a new version when its picture changes', () => {
		const avatar = (link: string) => ({ $type: 'blob', ref: { $link: link }, mimeType: 'image/png', size: 3 }) as const;
		const { version } = partyCard({ basics }, []);

		expect(partyCard({ basics: { ...basics, avatar: avatar('bafyone') } }, []).version).not.toBe(version);
		expect(partyCard({ basics: { ...basics, avatar: avatar('bafyone') } }, []).version).not.toBe(
			partyCard({ basics: { ...basics, avatar: avatar('bafytwo') } }, []).version
		);
	});
});
