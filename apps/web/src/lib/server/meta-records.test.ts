import { AtUri } from '@atproto/syntax';
import { describe, expect, it } from 'vitest';
import type { DjActivity } from '#lib/dj.ts';
import { djProfiles, type PageRecords, profileRecords, projectRecords, recordTags } from './meta-records';

const DJ = 'did:plc:dj';

const MANAGER = 'did:plc:manager';

const PROJECT = 'at://did:plc:root/computer.localnetwork.project/3kit';

/** Every value parses as an AT URI whose repo is a DID. */
const expectDidUris = (records: PageRecords) => {
	for (const uri of [...records.canonical, ...records.alternate, ...records.author])
		expect(new AtUri(uri).host, uri).toMatch(/^did:[a-z]+:/);
};

describe('projectRecords', () => {
	it('makes the project canonical and credits no author', () => {
		expect(projectRecords({ uri: PROJECT })).toEqual({ canonical: [PROJECT], alternate: [], author: [] });
	});

	it('takes another canonical record and the alternates a page shows, keeping only DID-based ones, once each', () => {
		const kit = 'at://did:plc:root/computer.localnetwork.epk/3kit';
		const set = `at://${DJ}/computer.localnetwork.dj.set/3set`;

		const records = projectRecords(
			{ uri: PROJECT },
			{
				canonical: kit,
				alternate: [PROJECT, set, set, undefined, 'at://neon.test/computer.localnetwork.dj.set/3x', 'not a uri']
			}
		);

		expect(records).toEqual({ canonical: [kit], alternate: [PROJECT, set], author: [] });
		expectDidUris(records);
	});
});

describe('djProfiles', () => {
	const activity = (did: string, withProfile: boolean): DjActivity => ({
		did,
		handle: null,
		profile: withProfile ? { generatedAt: '2026-01-01T00:00:00Z' } : null,
		sets: []
	});

	it("names each manager's stats record when they're at hand, and none while they're streamed", () => {
		expect(djProfiles([activity(DJ, true), activity(MANAGER, false)])).toEqual([
			`at://${DJ}/computer.localnetwork.dj.profile/self`
		]);
		expect(djProfiles(Promise.resolve([activity(DJ, true)]))).toEqual([]);
	});
});

describe('profileRecords', () => {
	it("makes a person's profile record canonical and them its author", () => {
		const records = profileRecords({ did: DJ });

		expect(records).toEqual({
			canonical: [`at://${DJ}/computer.localnetwork.profile/self`],
			alternate: [],
			author: [`at://${DJ}`]
		});
		expectDidUris(records);
	});

	it('names nothing for an account without a profile record', () => {
		expect(profileRecords(null)).toEqual({ canonical: [], alternate: [], author: [] });
	});
});

describe('recordTags', () => {
	it('writes one at-tag per record, in order, with each value escaped for its attribute', () => {
		expect(
			recordTags({
				canonical: ['at://did:plc:root/computer.localnetwork.project/1'],
				alternate: ['at://did:plc:dj/computer.localnetwork.dj.set/2', 'at://did:plc:dj/x/"><script>'],
				author: ['at://did:plc:dj']
			})
		).toBe(
			'<meta name="at:canonical" content="at://did:plc:root/computer.localnetwork.project/1" />' +
				'<meta name="at:alternate" content="at://did:plc:dj/computer.localnetwork.dj.set/2" />' +
				'<meta name="at:alternate" content="at://did:plc:dj/x/&quot;&gt;&lt;script&gt;" />' +
				'<meta name="at:author" content="at://did:plc:dj" />'
		);
		expect(recordTags({ canonical: [], alternate: [], author: [] })).toBe('');
	});
});
