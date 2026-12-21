import { deepStrictEqual } from 'node:assert/strict';
import { AtUri } from '@atproto/syntax';
import PQueue from 'p-queue';
import { CALENDAR_EVENT, COLLECTION } from '#lib/nsid.ts';
import type { DirectoryOutputs, HappyViewClient } from '../../src/lib/server/happyview/client.ts';
import { FOLLOWS, type RefreshTarget, refreshTargets } from '../../src/lib/server/happyview/refresh.ts';
import { syncHappyView } from '../../src/lib/server/happyview/sync.ts';

type Name = keyof DirectoryOutputs;

type Params = NonNullable<Parameters<HappyViewClient['query']>[1]>;

/** The queries that answer a page at a time, with a `cursor` for the next. */
type Paged = 'searchPerformers' | 'listShows' | 'listRecords';

/** One directory query to ask both instances. */
export type ParityCase = { name: Name; params: Params };

/** A query the two instances answered differently, with what differed. */
export type Mismatch = ParityCase & { diff: string };

/** How many queries or re-reads run at once on each instance. */
const CONCURRENCY = 4;

/** The most URIs or actors the directory's batch queries take (their lexicons' maxLength). */
const URIS = 25;

const ACTORS = 10;

const chunks = <T>(items: T[], size: number): T[][] =>
	Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

const unique = <T>(items: T[]): T[] => [...new Set(items)];

/** Every page of a paged query, as the cases that ask for each page and `client`'s answers to them. */
async function walk<K extends Paged>(client: HappyViewClient, name: K, params: Params) {
	const cases: ParityCase[] = [];
	const answers: DirectoryOutputs[K][] = [];
	const seen = new Set<string>();
	let cursor: string | undefined;

	do {
		const page = cursor ? { ...params, cursor } : params;
		cases.push({ name, params: page });
		answers.push(await client.query(name, page));

		if (cursor) seen.add(cursor);
		cursor = answers.at(-1)!.cursor;
	} while (cursor && !seen.has(cursor));

	return { cases, answers };
}

/** The DJs the root lists, by DID (each DJ listing's key), whether or not `client` has their profiles yet. */
async function listedDjs(client: HappyViewClient, rootDid: string): Promise<string[]> {
	const { answers } = await walk(client, 'listRecords', {
		actor: rootDid,
		collection: COLLECTION.listingProfile,
		limit: 100
	});

	return answers.flatMap((page) => page.records.map((record) => new AtUri(record.uri).rkey));
}

/** Every DJ `client` lists, by performer URI (their profile's) and by DID, whose records the directory keeps. */
async function performers(client: HappyViewClient) {
	const walked = await walk(client, 'searchPerformers', { sort: 'name', limit: 60 });
	const uris = walked.answers.flatMap((page) => page.performers.map((performer) => performer.profile.uri));
	const djs = unique(uris.map((uri) => new AtUri(uri).host));

	return { ...walked, uris, djs };
}

/**
 * The queries to compare: every computer.localnetwork.directory.* query but listProofs, which answers with a PDS's
 * records rather than the instance's, asked about the root and about the listed DJs, shows, sets, artists, records and
 * the root's calendar events `old` knows (each page of the paged ones), and each record collection in `collections` for
 * the root and every one of those DJs.
 */
export async function parityCases(old: HappyViewClient, rootDid: string, collections: string[]): Promise<ParityCase[]> {
	const found = await performers(old);
	const shows = await walk(old, 'listShows', { limit: 100 });
	const accounts = unique([rootDid, ...found.djs]);
	const actorChunks = chunks(accounts, ACTORS);
	const sets = await Promise.all(actorChunks.map((actors) => old.query('listSets', { actors, limit: 100 })));
	const { artists } = await old.query('searchArtists', { limit: 50 });

	const records = await Promise.all(
		accounts.flatMap((actor) =>
			collections.map((collection) => walk(old, 'listRecords', { actor, collection, limit: 100 }))
		)
	);

	const setUris = sets.flatMap((answer) => answer.sets.map((set) => set.uri));
	const showUris = shows.answers.flatMap((page) => page.shows.map((show) => show.uri));

	const recordUris = records.flatMap(({ answers }) =>
		answers.flatMap((page) => page.records.map((record) => record.uri))
	);

	// The root's calendar events, whose RSVPs getRsvpStatus counts.
	const events = recordUris.filter((uri) => uri.startsWith(`at://${rootDid}/${CALENDAR_EVENT}/`));

	return [
		{ name: 'getStats', params: {} },
		{ name: 'searchPerformers', params: {} },
		{ name: 'matchPerformers', params: { includeOutOfRange: true, limit: 50 } },
		{ name: 'getCharts', params: { limit: 100 } },
		{ name: 'searchArtists', params: { limit: 50 } },
		...found.cases,
		...shows.cases,
		...found.uris.flatMap((uri): ParityCase[] => [
			{ name: 'getFollowStatus', params: { subject: uri } },
			{ name: 'listShows', params: { performers: [uri], limit: 100 } }
		]),
		...actorChunks.map((actors): ParityCase => ({ name: 'listSets', params: { actors, limit: 100 } })),
		...chunks(setUris, URIS).map((uris): ParityCase => ({ name: 'getSets', params: { uris } })),
		...chunks(showUris, URIS).map((uris): ParityCase => ({ name: 'getShows', params: { uris } })),
		...artists.map((artist): ParityCase => ({
			name: 'getArtist',
			params: artist.mbid ? { mbid: artist.mbid } : { name: artist.name }
		})),
		...records.flatMap(({ cases }) => cases),
		...events.map((subject): ParityCase => ({ name: 'getRsvpStatus', params: { subject } })),
		...chunks(recordUris, URIS).map((uris): ParityCase => ({ name: 'getRecords', params: { uris } }))
	];
}

/** What a query answered, or the error it failed with, so a query failing on one instance only is a difference too. */
const answer = (client: HappyViewClient, { name, params }: ParityCase) =>
	client.query(name, params).catch((error) => ({ error: error instanceof Error ? error.message : String(error) }));

/** Asks `old` and `next` each case, and returns the ones they answered differently. */
export async function compare(cases: ParityCase[], old: HappyViewClient, next: HappyViewClient): Promise<Mismatch[]> {
	const queue = new PQueue({ concurrency: CONCURRENCY });

	const results = await Promise.all(
		cases.map((parityCase) =>
			queue.add(async (): Promise<Mismatch | null> => {
				const [before, after] = await Promise.all([answer(old, parityCase), answer(next, parityCase)]);

				try {
					deepStrictEqual(after, before);

					return null;
				} catch (error) {
					// SAFETY: deepStrictEqual throws an AssertionError, whose message is the diff.
					return { ...parityCase, diff: (error as Error).message };
				}
			})
		)
	);

	return results.filter((result) => result !== null && result !== undefined);
}

/**
 * Brings `next` in step with this app the way it does on boot: re-reads the root's repo (syncHappyView), then re-reads
 * what refreshTargets lists and every listed DJ's shows, a collection per job (per 500 accounts), and waits up to
 * `waitMs` for each job. FOLLOWS go once the rest have finished, since their scripts keep a follow only when what it
 * rests on is kept. The DJs come from the root's DJ listings, since `next` has none of their profiles before those
 * re-reads, and they stand in for the Bluesky follow readers too: a DJ whose press kits don't read follows has their
 * follows dropped by the follow script. Returns how many jobs ended in each status, with a collection HappyView turned
 * away counted once, as its error, or as `refused` when it re-reads no account of that collection.
 */
export async function syncLikeTheApp(
	next: HappyViewClient,
	options: { rootDid: string; userinputSpace?: string; waitMs: number }
): Promise<Record<string, number>> {
	await syncHappyView(next, options.rootDid);
	const djs = await listedDjs(next, options.rootDid);
	const listed = async () => djs;

	const targets: RefreshTarget[] = [
		...refreshTargets(options.rootDid, { djs: listed, followReaders: listed, userinputSpace: options.userinputSpace }),
		{ collection: COLLECTION.show, accounts: listed }
	];

	const queue = new PQueue({ concurrency: CONCURRENCY });

	const reread = ({ collection, accounts }: RefreshTarget) =>
		queue.add(async () => {
			try {
				const jobs = await next.backfill(collection, await accounts?.());

				if (!jobs) return ['refused'];

				return await Promise.all(jobs.map(async (job) => (await next.awaitBackfill(job, options.waitMs)) ?? 'unknown'));
			} catch (error) {
				return [`error: ${error instanceof Error ? error.message : String(error)}`];
			}
		});

	const isFollows = ({ collection }: RefreshTarget) => FOLLOWS.has(collection);
	const rest = targets.values().filter((target) => !isFollows(target));
	const statuses = await Promise.all(rest.map(reread));

	statuses.push(...(await Promise.all(targets.values().filter(isFollows).map(reread))));

	return Object.fromEntries([...Map.groupBy(statuses.flat(), String)].map(([status, all]) => [status, all.length]));
}
