import { describe, expect, it } from 'vitest';
import { USERINPUT } from '#lib/bug-report.ts';
import { BSKY_FOLLOW, COLLECTION, KEYTRACE_CLAIM, VERIFICATION } from '#lib/nsid.ts';
import { DJ_COLLECTIONS, refreshTargets } from './refresh';

const ROOT = 'did:plc:root';

describe('refreshTargets', () => {
	it("re-reads the DJs' collections from the root and every listed DJ, asking for them once, and the root's public records", async () => {
		let asked = 0;

		const targets = refreshTargets(ROOT, {
			djs: async () => {
				asked += 1;

				return ['did:plc:dj', 'did:plc:member'];
			},
			followReaders: async () => ['did:plc:dj'],
			userinputSpace: `at://did:plc:userinput/${USERINPUT.space}/3kspace`
		});

		const read = await Promise.all(targets.map(async ({ collection, accounts }) => [collection, await accounts()]));

		expect(Object.fromEntries(read)).toEqual({
			...Object.fromEntries(DJ_COLLECTIONS.map((collection) => [collection, [ROOT, 'did:plc:dj', 'did:plc:member']])),
			[BSKY_FOLLOW]: ['did:plc:dj'],
			[VERIFICATION]: [ROOT],
			[COLLECTION.listingProfile]: [ROOT],
			[COLLECTION.listing]: [ROOT],
			[COLLECTION.performerFormerly]: [ROOT],
			[COLLECTION.performerUnclaimed]: [ROOT],
			[USERINPUT.space]: ['did:plc:userinput']
		});
		expect(DJ_COLLECTIONS).toContain(KEYTRACE_CLAIM);
		expect(asked).toBe(1);
	});
});
