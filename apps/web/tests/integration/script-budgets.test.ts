import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DIRECTORY } from '../../src/lib/nsid.ts';
import { lexicons } from '../../src/lib/server/atproto/lexicons.ts';
import { largeDirectories, type LargeDirectory, queryUrl } from '../../src/lib/server/testing/large-directories.ts';
import { TestNetwork } from './network.ts';

/**
 * Three quarters of production's 1,000,000 instructions a run, so a query fails here once its largest input takes more
 * than that, as web-ci.yml's second `happyview:test` run holds the record scripts.
 */
const BUDGET = 750_000;

// The directory's queries read the record store in SQL, which `hpy happyview test` can't run, so they're held to the
// limit here, in HappyView on Postgres, over the largest directories the unit tests run them on.
describe('the directory queries on their largest inputs', () => {
	let net: TestNetwork;
	let directories: Awaited<ReturnType<typeof largeDirectories>>;

	beforeAll(async () => {
		net = await TestNetwork.create([]);
		await net.happyView.limitInstructions(BUDGET);
		directories = await largeDirectories(net.rootDid);
	});
	afterAll(async () => {
		await net?.close();
	});

	/** Holds only `directory`'s records, and answers each of its queries with what its lexicon allows. */
	async function answers({ records, queries }: LargeDirectory): Promise<void> {
		await net.happyView.seed(records);

		for (const [name, params] of queries) {
			const response = await fetch(queryUrl(net.happyView.url, name, params));
			const body: unknown = await response.json();

			// HappyView answers a run past the limit with a 408, whose body says why.
			expect({ name, status: response.status, error: response.ok ? undefined : body }).toEqual({
				name,
				status: 200,
				error: undefined
			});
			lexicons.assertValidXrpcOutput(DIRECTORY[name], body);
		}
	}

	it('searches and matches 1,000 listed DJs', async () => {
		await expect(answers(directories.djs)).resolves.toBeUndefined();
	});

	it('filters and matches 1,000 listed DJs with 10 fee levels each', async () => {
		await expect(answers(directories.djsWithFeeLevels)).resolves.toBeUndefined();
	});

	it('lists from 1,000 upcoming shows', async () => {
		await expect(answers(directories.upcoming)).resolves.toBeUndefined();
	});

	it('counts supports over 2,000 sets and 500-track ones', async () => {
		await expect(answers(directories.djSets)).resolves.toBeUndefined();
	});
});
