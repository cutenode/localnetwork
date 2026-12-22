import { describe, expect, it, vi } from 'vitest';
import {
	djSetLabel,
	accountLabel,
	feeLabel,
	feeSummary,
	formatDate,
	formatShowDate,
	kindLabel,
	nightLabel,
	ownProfileUrl,
	placeLabel,
	pluralize,
	shortCount,
	requestTitle,
	shortDid,
	stageName,
	timeAgo
} from './format';
import { inLocale } from './testing/locale.ts';
import { request } from './testing/requests';
import { ADDRESS } from './places.ts';
import type { Address, Fee } from './types';

const LEEDS: Address = { $type: ADDRESS, locality: 'Leeds', region: 'England', country: 'GB' };

const profile = (fees?: Fee[]) => ({ fees, location: LEEDS });

/** What `read` gives with the reader's clock in Tokyo, nine hours ahead of the tests' UTC. */
function inTokyo<T>(read: () => T): T {
	vi.stubEnv('TZ', 'Asia/Tokyo');

	try {
		return read();
	} finally {
		vi.unstubAllEnvs();
	}
}

// A process's first switch to a time zone reads that zone's data from disk, which stalled a test here for 14 s on a busy
// CI runner (LOC-1529). So the file makes that first switch as it loads, off every test's clock.
inTokyo(() => formatDate('2026-12-12T20:00:00.000Z'));

describe('format helpers', () => {
	it('labels accounts and DIDs', () => {
		expect(accountLabel({ did: 'did:plc:abc', handle: 'a.test' })).toBe('@a.test');
		expect(accountLabel({ did: 'did:plc:abcdefghijklmnopqrstuvwxyz', handle: null })).toBe('did:plc:abcdef…uvwxyz');
		expect(accountLabel(null)).toBe('unknown');
		expect(shortDid('did:plc:short')).toBe('did:plc:short');
	});

	it('names a profile by its alias while its performer section is on', () => {
		const basics = { name: 'Mara Lind' };

		expect(stageName({ basics, performer: {}, alias: 'Zephyr' })).toBe('Zephyr');
		expect(stageName({ basics, alias: 'Zephyr' })).toBe('Mara Lind');
		expect(stageName({ basics, performer: {} })).toBe('Mara Lind');
	});

	it('formats relative and absolute times', () => {
		const now = Date.parse('2026-10-04T12:00:00Z');
		expect(timeAgo('2026-10-04T11:59:30Z', now)).toBe('just now');
		expect(timeAgo('2026-10-04T10:00:00Z', now)).toBe('2 hours ago');
		expect(timeAgo('2026-10-11T12:00:00Z', now)).toBe('next week');
		expect(timeAgo(null)).toBe('');
		expect(formatDate('2026-10-04T12:00:00Z')).toBe('Oct 4, 2026');
		expect(formatDate('nonsense')).toBe('');
	});

	it('formats fees, kinds, places, and counts', () => {
		expect(feeLabel({ tier: 'emerging' })).toBe('Emerging');
		expect(feeLabel({ tier: 'established', label: 'Club nights' })).toBe('Established');
		expect(feeSummary(profile())).toBe('');
		expect(feeSummary(profile([{ tier: 'emerging' }]))).toBe('Emerging');
		expect(feeSummary(profile([{ tier: 'emerging' }, { tier: 'headliner' }, { tier: 'community' }]))).toBe(
			'Emerging +2'
		);
		expect(kindLabel('duo')).toBe('Duo / B2B pair');
		expect(placeLabel(LEEDS)).toBe('Leeds, England, GB');
		expect(placeLabel({ $type: ADDRESS, locality: 'Berlin', region: 'Berlin', country: 'DE' })).toBe('Berlin, DE');
		// Another app's kind of place, or none, has no label, whatever fields it shares with an address.
		const elsewhere = { $type: 'app.example.place', locality: 'Leeds', country: 'GB' };
		expect(placeLabel(elsewhere)).toBe('');
		expect(placeLabel(undefined)).toBe('');
		expect(pluralize(1, 'set')).toBe('1 set');
		expect(pluralize(1200, 'city', 'cities')).toBe('1,200 cities');
	});

	it('labels a set by its title, else its venue, else as untitled', () => {
		expect(djSetLabel({ title: 'Tidal Hours', venue: 'Halle Nord', date: '2026-11-13' })).toMatch(/^Tidal Hours · /);
		expect(djSetLabel({ venue: 'Halle Nord', date: '2026-11-13' })).toMatch(/^Halle Nord · /);
		expect(djSetLabel({ date: '2026-11-13' })).toMatch(/^Untitled set · /);
	});

	it('shows show dates as the wall-clock time that was entered', () => {
		inTokyo(() => {
			expect(formatDate('2026-12-12T20:00:00.000Z')).toBe('Dec 13, 2026');
			expect(formatShowDate('2026-12-12T20:00:00.000Z')).toBe('Dec 12, 2026');
			expect(formatShowDate('2026-12-12T23:30:00.000Z', true)).toMatch(/^Dec 12, 2026, 11:30\sPM$/);
			expect(formatShowDate(null)).toBe('');
		});
	});
});

describe('shortCount', () => {
	it('should keep a count under a thousand whole and shorten bigger ones to three or four characters', () => {
		// Act
		const counts = [13, 999, 5612, 48230, 123456, 1204000, 15300000].map(shortCount);

		// Assert
		expect(counts).toEqual(['13', '999', '5.6K', '48K', '123K', '1.2M', '15M']);
	});
});

describe('requestTitle', () => {
	it('names the kind and the venue or DJ, or the requester for their own listing', () => {
		expect(requestTitle(request('claim', { venue: { key: '3kv', name: 'Harbour Hall' } }))).toBe('Claim: Harbour Hall');
		expect(requestTitle(request('claim'))).toBe('Claim: Unclaimed DJ');
		expect(requestTitle(request('list'))).toBe('Listing: @neon.test');
	});
});

describe("formatting in the reader's locale", () => {
	const now = Date.parse('2026-10-04T12:00:00Z');

	const formatted = () => [
		formatDate('2026-11-14T20:00:00Z', { dateStyle: 'medium', timeZone: 'UTC' }),
		formatShowDate('2026-11-14T22:00:00.000Z', true),
		nightLabel('2026-11-14T22:00:00.000Z'),
		timeAgo('2026-10-04T10:00:00Z', now),
		timeAgo('2026-10-04T10:00:00Z', now, 'narrow'),
		pluralize(1200, 'show')
	];

	it('formats as English by default', () => {
		expect(formatted()).toEqual([
			'Nov 14, 2026',
			expect.stringMatching(/^Nov 14, 2026, 10:00\sPM$/),
			'Sat 14 Nov',
			'2 hours ago',
			'2h ago',
			'1,200 shows'
		]);
	});

	it('formats en-XA exactly as English, so the pseudo-locale only changes the words', async () => {
		expect(await inLocale('en-XA', formatted)).toEqual(formatted());
	});
});

describe('ownProfileUrl', () => {
	const at = (path: string) => new URL(path, 'https://localnetwork.test');

	it("takes /@me to the viewer's own profile, keeping the query and the field it points at", () => {
		const viewer = { did: 'did:plc:neon', handle: 'neon.test' };

		expect(ownProfileUrl(at('/@me?edit#bio'), viewer)).toBe('/@neon.test?edit#bio');
		expect(ownProfileUrl(at('/@me#menu'), { did: 'did:plc:neon', handle: null })).toBe('/@did:plc:neon#menu');
	});

	it('leaves every other address, and /@me with nobody signed in, to the server', () => {
		expect(ownProfileUrl(at('/@meg.test?edit#bio'), { did: 'did:plc:neon', handle: 'neon.test' })).toBeNull();
		expect(ownProfileUrl(at('/@me?edit#bio'), null)).toBeNull();
	});
});
