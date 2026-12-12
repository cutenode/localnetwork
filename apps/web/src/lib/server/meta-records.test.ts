import { AtUri } from '@atproto/syntax';
import { describe, expect, it } from 'vitest';
import { type PageRecords, profileRecords, recordTags } from './meta-records';

const DJ = 'did:plc:dj';

/** Every value parses as an AT URI whose repo is a DID. */
const expectDidUris = (records: PageRecords) => {
	for (const uri of [...records.canonical, ...records.alternate, ...records.author])
		expect(new AtUri(uri).host, uri).toMatch(/^did:[a-z]+:/);
};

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
				canonical: ['at://did:plc:root/computer.localnetwork.listing/1'],
				alternate: ['at://did:plc:dj/computer.localnetwork.dj.set/2', 'at://did:plc:dj/x/"><script>'],
				author: ['at://did:plc:dj']
			})
		).toBe(
			'<meta name="at:canonical" content="at://did:plc:root/computer.localnetwork.listing/1" />' +
				'<meta name="at:alternate" content="at://did:plc:dj/computer.localnetwork.dj.set/2" />' +
				'<meta name="at:alternate" content="at://did:plc:dj/x/&quot;&gt;&lt;script&gt;" />' +
				'<meta name="at:author" content="at://did:plc:dj" />'
		);
		expect(recordTags({ canonical: [], alternate: [], author: [] })).toBe('');
	});
});
