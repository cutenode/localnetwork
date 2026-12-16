import { describe, expect, it } from 'vitest';
import { USERINPUT } from '#lib/bug-report.ts';
import { BSKY_FOLLOW, COLLECTION, KEYTRACE_CLAIM, VERIFICATION } from '#lib/nsid.ts';
import { DJ_COLLECTIONS, FOLLOWS, refreshTargets } from './refresh';

const ROOT = 'did:plc:root';

describe('refreshTargets', () => {
	it("re-reads the DJs' collections from the root and every listed DJ, asking for them once, the root's public records, then follows", async () => {
		let asked = 0;

		const targets = refreshTargets(ROOT, {
			djs: async () => {
				asked += 1;

				return ['did:plc:dj', 'did:plc:member'];
			},
			followReaders: async () => ['did:plc:dj'],
			userinputSpace: `at://did:plc:userinput/${USERINPUT.space}/3kspace`
		});

		const read = await Promise.all(targets.map(async ({ collection, accounts }) => [collection, await accounts?.()]));

		expect(Object.fromEntries(read)).toStrictEqual({
			...Object.fromEntries(DJ_COLLECTIONS.map((collection) => [collection, [ROOT, 'did:plc:dj', 'did:plc:member']])),
			[VERIFICATION]: [ROOT],
			[COLLECTION.listingProfile]: [ROOT],
			[COLLECTION.listing]: [ROOT],
			[COLLECTION.performerFormerly]: [ROOT],
			[COLLECTION.performerUnclaimed]: [ROOT],
			[COLLECTION.city]: [ROOT],
			[USERINPUT.space]: ['did:plc:userinput'],
			[BSKY_FOLLOW]: ['did:plc:dj'],
			[COLLECTION.follow]: undefined
		});
		expect(targets.slice(-FOLLOWS.size).map(({ collection }) => collection)).toEqual([...FOLLOWS]);
		expect(DJ_COLLECTIONS).toContain(KEYTRACE_CLAIM);
		expect(asked).toBe(1);
	});
});
