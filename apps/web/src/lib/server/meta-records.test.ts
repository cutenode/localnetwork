import { AtUri } from '@atproto/syntax';
import { describe, expect, it } from 'vitest';
import { eventRecords, type PageRecords, profileRecords, recordTags } from './meta-records';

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

describe('eventRecords', () => {
	const COPY = 'at://did:plc:root/community.lexicon.calendar.event/3mwinter';

	const person = (did: string, role: string, via: string, hidden = false) => ({ did, role, via, hidden });

	it("makes the calendar copy an alternate, and the party's public people who joined themselves its authors", () => {
		const records = eventRecords(COPY, [
			person('did:plc:host', 'host', 'created'),
			person('did:plc:invited', 'cohost', 'invite'),
			person('did:plc:linked', 'cohost', 'link'),
			person('did:plc:asked', 'cohost', 'request'),
			person('did:plc:added', 'cohost', 'staff'),
			person('did:plc:claimed', 'host', 'claim'),
			person('did:plc:hidden', 'cohost', 'invite', true),
			person('did:plc:door', 'door', 'invite')
		]);

		expect(records).toEqual({
			canonical: [],
			alternate: [COPY],
			author: ['at://did:plc:host', 'at://did:plc:invited', 'at://did:plc:linked', 'at://did:plc:asked']
		});
		expectDidUris(records);
	});

	it('names no alternate for an event without a calendar copy', () => {
		expect(eventRecords(undefined, [])).toEqual({ canonical: [], alternate: [], author: [] });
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
