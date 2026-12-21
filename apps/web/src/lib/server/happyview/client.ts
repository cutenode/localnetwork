import { setTimeout as sleep } from 'node:timers/promises';
import type { JsonObject } from '@atproto/lex-json';
import { z } from 'zod';
import type { MatchBreakdown, MatchNote } from '#lib/matching.ts';
import { DIRECTORY } from '#lib/nsid.ts';
import type { Charts, DirectoryPlace, DjSetView, SupportedArtist, TrackPlays } from '#lib/types.ts';
import { lexicons } from '../atproto/lexicons';
import type { Config } from '../config';

/** A HappyView script, keyed by its trigger (`record.index:<nsid>`), and its source. */
export type HappyViewScript = { id: string; body: string };

/** The longest search text the directory's queries take, in UTF-8 bytes (their lexicons' maxLength). */
export const QUERY_BYTES = 100;

/** A listed DJ's profile as the directory serves it (`computer.localnetwork.directory.defs#profileView`). */
export type DirectoryProfile = {
	uri: string;
	cid: string;
	record: JsonObject;
	/** The root's listing of it. */
	listing: string;
	/** What it was searched by: its performer section's genres, or the ones the DJ plays most. */
	genres: string[];
	distanceM?: number;
};

/** A performer the directory found (`computer.localnetwork.directory.defs#performerView`): a listed DJ. */
export type DirectoryPerformer = { profile: DirectoryProfile };

/** A DJ who played an artist's tracks (`#djView`). */
export type DirectoryDj = { did: string };

/** A record as the directory indexed it (`computer.localnetwork.directory.defs#recordView`), as its record script kept it. */
export type DirectoryRecord = { uri: string; cid: string; value: JsonObject };

type Facet = { value: string; count: number };

/** A show as the directory serves it (`computer.localnetwork.directory.defs#showView`). */
export type DirectoryShow = {
	uri: string;
	cid: string;
	record: JsonObject;
	/** The calendar event the show announces, as its author last wrote it. */
	event: JsonObject;
	performer: DirectoryPerformer;
	distanceM?: number;
};

export type DirectoryMatch = {
	performer: DirectoryPerformer;
	score: number;
	inRange: boolean;
	breakdown: MatchBreakdown;
	reasons: MatchNote[];
	warnings: MatchNote[];
};

/** What each directory query answers, as its lexicon in lexicons/computer/localnetwork/directory describes it. */
export type DirectoryOutputs = {
	searchPerformers: { performers: DirectoryPerformer[]; total: number; cursor?: string };
	matchPerformers: { matches: DirectoryMatch[] };
	getStats: {
		total: number;
		djs: number;
		cityCount: number;
		genres: Facet[];
		cities: DirectoryPlace[];
	};
	getSets: { sets: DjSetView[] };
	listSets: { sets: DjSetView[] };
	listShows: { shows: DirectoryShow[]; cursor?: string };
	getShows: { shows: DirectoryShow[] };
	getFollowStatus: { followers: number; follows: string[] };
	getRsvpStatus: { going: number; interested: number; rsvps: { uri: string; status: string }[] };
	getCharts: Charts;
	getArtist: { artist?: SupportedArtist; tracks: TrackPlays[]; djs: DirectoryDj[] };
	searchArtists: { artists: SupportedArtist[] };
	getRecords: { records: DirectoryRecord[] };
	listRecords: { records: DirectoryRecord[]; cursor?: string };
	listProofs: { records: DirectoryRecord[] };
};

export type DirectoryStats = DirectoryOutputs['getStats'];

/** Query params before encoding. Arrays become repeated keys, the way XRPC sends them. */
type QueryParams = Record<string, string | number | boolean | string[] | undefined>;

/**
 * A script HappyView serves (GET /admin/scripts): a handler from the deployed project (`path` names its file), or one
 * added in the dashboard (`path` null), which a project file with the same id shadows when `shadowsStored`. `runnable`
 * is false while no installed interpreter claims its language.
 */
const servedScript = z
	.object({
		id: z.string(),
		script_type: z.string(),
		body: z.string(),
		path: z.string().nullable(),
		shadows_stored: z.boolean(),
		runnable: z.boolean()
	})
	.transform(({ script_type, shadows_stored, ...script }) => ({
		...script,
		language: script_type,
		shadowsStored: shadows_stored
	}));

export type ServedScript = z.output<typeof servedScript>;

/** A module of the deployed project that handlers import (GET /admin/scripts/modules), by its project-relative path. */
const projectModule = z.object({ path: z.string(), source: z.string() });

export type ProjectModule = z.infer<typeof projectModule>;

/** A lexicon HappyView serves (GET /admin/lexicons), and whether a project file shadows a dashboard copy of it. */
const storedLexicon = z
	.object({ id: z.string(), shadows_stored: z.boolean() })
	.transform(({ id, shadows_stored }) => ({ id, shadowsStored: shadows_stored }));

type StoredLexicon = z.output<typeof storedLexicon>;

/**
 * Where each of its lexicons stands with publishing (GET /admin/lexicon-publishing): `current` once the published record
 * matches, and `autoPublish` when a rule has HappyView publish it without a click.
 */
const lexiconPublishing = z
	.object({ lexicons: z.array(z.object({ nsid: z.string(), status: z.string(), auto_publish: z.boolean() })) })
	.transform(({ lexicons: publishable }) =>
		publishable.map(({ nsid, status, auto_publish }) => ({ nsid, status, autoPublish: auto_publish }))
	);

export type LexiconPublication = z.output<typeof lexiconPublishing>[number];

const backfillJob = z.object({ id: z.string(), status: z.string() });

/**
 * The error HappyView answers a re-read of accounts with, as a 400 and no job, for a collection it backfills as a whole
 * from the network, as the hosted instance's record store does all of ours
 * (https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.48/crates/happyview-source-jetstream/src/backfill/mod.rs#L698-L712).
 */
const WHOLE_COLLECTION = 'is backfilled as a whole, not per account';

const BACKFILL_POLL_MS = 250;

/** The most accounts one backfill job takes (`dids` in POST /admin/backfill). */
const BACKFILL_DIDS = 500;

/**
 * Backfill statuses that end a job without all its work done. HappyView 3 pauses a job that ran out of retries with
 * repos still queued, until someone resumes it.
 */
export const BACKFILL_FAILED = new Set(['failed', 'cancelled', 'paused']);

const BACKFILL_DONE = new Set(['completed', ...BACKFILL_FAILED]);

/** How far behind HappyView's Jetstream consumer is (GET /admin/jetstream/status). */
export type JetstreamStatus = { connected: boolean; lagMs: number | null };

/** How one script trigger ran over a window: runs, the ones that ended any way but `ok`, and p95 wall time. */
export type ScriptHealth = { trigger: string; runs: number; failures: number; p95Ms: number };

/** Script health over a window (GET /admin/metrics/scripts), busiest trigger first. Empty while metrics are off. */
export type ScriptMetrics = { enabled: boolean; scripts: ScriptHealth[] };

const jetstreamStatus = z
	.object({ connected: z.boolean(), lag_ms: z.number().nullable() })
	.transform(({ connected, lag_ms }): JetstreamStatus => ({ connected, lagMs: lag_ms }));

const deadLetterCount = z.object({ count: z.number().int().nonnegative() });

const scriptMetrics = z
	.object({
		enabled: z.boolean(),
		scripts: z
			.array(
				z.object({
					trigger: z.string(),
					runs: z.number().int().nonnegative(),
					// `ok`, `trap`, `no_interpreter`, `error`, timeouts and instruction limits: anything but `ok` failed.
					outcomes: z.record(z.string(), z.number().int().nonnegative()),
					wall_ms: z.object({ p95: z.number() })
				})
			)
			.default([])
	})
	.transform(({ enabled, scripts }): ScriptMetrics => ({
		enabled,
		scripts: scripts
			.map(({ trigger, runs, outcomes, wall_ms }) => ({
				trigger,
				runs,
				failures: Object.entries(outcomes).reduce((sum, [outcome, count]) => sum + (outcome === 'ok' ? 0 : count), 0),
				p95Ms: wall_ms.p95
			}))
			.toSorted((a, b) => b.runs - a.runs)
	}));

/**
 * The admin permissions the re-reads (`syncHappyView`, Backfills, reindex, and the script versions they key on) and the
 * System page's health numbers use, so HAPPYVIEW_API_KEY needs exactly these. The app uploads nothing: the deploy
 * (scripts/happyview-deploy.ts) does, with a key of its own. @internal
 */
export const HAPPYVIEW_PERMISSIONS = [
	'scripts:read',
	'backfill:create',
	'backfill:read',
	'stats:read',
	'dead-letters:read',
	'metrics:read'
] as const;

const TIMEOUT_MS = 10_000;

/**
 * An admin's HappyView sign-in (a `HappyViewSession` from `@happyview/oauth-client-node`), which the manual scripts
 * use instead of an API key. It sends each admin call itself, signed with its DPoP key.
 */
export type AdminSession = { fetchHandler(url: string, init: RequestInit): Promise<Response> };

/** A directory query by name, with the params it sent. Keys only: values hold search text and lists of DIDs. */
type QueryKeys = { name: string; params: string[] };

export class HappyViewError extends Error {
	constructor(
		readonly status: number,
		message: string,
		/** The directory query that failed, for the logs. Unset for admin calls. */
		readonly query?: QueryKeys
	) {
		super(message);
		this.name = 'HappyViewError';
	}
}

/**
 * Talks to the HappyView instance that indexes listed DJs, their DJ records, press kits and shows, follows,
 * and the Bluesky and userinput.app records the site reads: directory queries over XRPC, plus the admin calls
 * that read what it serves and have it re-read records. The deploy uploads the dashboard's record scripts with it too.
 */
export class HappyViewClient {
	readonly url: string;
	private readonly apiKey?: string;
	private readonly session?: AdminSession;
	/** The API client directory queries identify themselves as. A server proves it with the secret. */
	private readonly client: Config['happyView']['client'];
	private readonly fetch: typeof globalThis.fetch;

	constructor(options: Config['happyView'] & { fetch?: typeof globalThis.fetch; session?: AdminSession }) {
		this.url = options.url;
		this.apiKey = options.apiKey;
		this.session = options.session;
		this.client = options.client;
		this.fetch = options.fetch ?? globalThis.fetch;
	}

	/** Runs a directory query. Params and output are checked against the query's lexicon. */
	async query<K extends keyof DirectoryOutputs>(name: K, params: QueryParams = {}): Promise<DirectoryOutputs[K]> {
		const nsid = DIRECTORY[name];
		lexicons.assertValidXrpcParams(nsid, params);

		const sent = Object.entries(params)
			.map(([key, value]) => [key, [value ?? []].flat()] as const)
			.filter(([, values]) => values.length > 0);

		// Percent-encoded by hand: HappyView doesn't read `+` as a space, which URLSearchParams would write.
		const query = sent.flatMap(([key, values]) => values.map((item) => `${key}=${encodeURIComponent(item)}`));

		const response = await this.request(`/xrpc/${nsid}?${query.join('&')}`, {
			query: { name, params: sent.map(([key]) => key) }
		});

		// SAFETY: assertValidXrpcOutput checked the body against the query's lexicon, which DirectoryOutputs mirrors.
		return lexicons.assertValidXrpcOutput(nsid, await response.json()) as DirectoryOutputs[K];
	}

	/** Whether this client can make admin calls, which need HAPPYVIEW_API_KEY or an admin's session. */
	get admin(): boolean {
		return this.apiKey !== undefined || this.session !== undefined;
	}

	/** Whether HappyView answers at all, within a couple of seconds. */
	async health(): Promise<boolean> {
		const response = await this.fetch(`${this.url}/health`, { signal: AbortSignal.timeout(2_000) }).catch(() => null);

		return response?.ok ?? false;
	}

	/** Every script HappyView serves: the deployed project's handlers and the dashboard's (`scripts:read`). */
	async scripts(): Promise<ServedScript[]> {
		const response = await this.request('/admin/scripts', { admin: true });

		return z.array(servedScript).parse(await response.json());
	}

	/** The source of every module the deployed project's handlers can import (`scripts:read`). */
	async modules(): Promise<ProjectModule[]> {
		const response = await this.request('/admin/scripts/modules', { admin: true });

		return z.array(projectModule).parse(await response.json());
	}

	/** Saves a TypeScript script in the dashboard, replacing the one with its id (`scripts:manage`). */
	async putScript(script: HappyViewScript): Promise<void> {
		await this.request('/admin/scripts', { admin: true, body: { ...script, script_type: 'typescript' } });
	}

	/**
	 * Deletes a dashboard script (`scripts:manage`). While a deployed project has a file with the same id, HappyView
	 * deletes that file instead and keeps the dashboard copy.
	 */
	async deleteScript(id: string): Promise<void> {
		await this.request(`/admin/scripts/${encodeURIComponent(id)}`, { admin: true, method: 'DELETE' });
	}

	/** Every lexicon HappyView serves, and whether a project file shadows a dashboard copy of it (`lexicons:read`). */
	async lexicons(): Promise<StoredLexicon[]> {
		const response = await this.request('/admin/lexicons', { admin: true });

		return z.array(storedLexicon).parse(await response.json());
	}

	/**
	 * Deletes a dashboard lexicon, keeping its records (`lexicons:delete`). While a deployed project defines it,
	 * HappyView takes it out of the project instead and keeps the dashboard copy.
	 */
	async deleteLexicon(id: string): Promise<void> {
		await this.request(`/admin/lexicons/${encodeURIComponent(id)}`, { admin: true, method: 'DELETE' });
	}

	/** Each lexicon HappyView can publish, with its publishing status (`lexicons:read`). */
	async lexiconPublishing(): Promise<LexiconPublication[]> {
		const response = await this.request('/admin/lexicon-publishing', { admin: true });

		return lexiconPublishing.parse(await response.json());
	}

	/**
	 * Asks HappyView to re-read the records of `collection` in each repo `dids` lists from its PDS, through the record
	 * script. HappyView takes 500 accounts per job, so a longer list starts a job per 500, one after another. Without
	 * `dids`, one job re-reads every account the relay lists as holding records of `collection` (HappyView's network
	 * backfill). Returns the job ids, or null when HappyView refuses to re-read accounts of `collection` because it
	 * backfills it as a whole, as the hosted instance does all of ours: their records come from its network crawl instead.
	 */
	async backfill(collection: string, dids?: string[]): Promise<string[] | null> {
		const start = async (body: { collection: string; dids?: string[] }) => {
			const response = await this.request('/admin/backfill', { admin: true, body });

			return backfillJob.parse(await response.json()).id;
		};

		if (!dids) return [await start({ collection })];
		const jobs: string[] = [];

		try {
			for (let first = 0; first < dids.length; first += BACKFILL_DIDS)
				jobs.push(await start({ collection, dids: dids.slice(first, first + BACKFILL_DIDS) }));
		} catch (error) {
			const isWholeCollection =
				error instanceof HappyViewError && error.status === 400 && error.message.includes(WHOLE_COLLECTION);

			if (isWholeCollection) return null;
			throw error;
		}

		return jobs;
	}

	/** A backfill job's status (`running`, `completed`, `failed`, ...), or null when HappyView doesn't know it. */
	async backfillStatus(id: string): Promise<string | null> {
		const response = await this.request('/admin/backfill/status', { admin: true });

		const job = z
			.array(backfillJob)
			.parse(await response.json())
			.find((listed) => listed.id === id);

		return job?.status ?? null;
	}

	/**
	 * Polls a backfill job until it's done or `waitMs` passes, and returns its last status (null when HappyView
	 * doesn't know the job). A job still running at the deadline carries on in HappyView.
	 */
	async awaitBackfill(id: string, waitMs: number): Promise<string | null> {
		const deadline = Date.now() + waitMs;
		let status = await this.backfillStatus(id);

		while (status && !BACKFILL_DONE.has(status) && Date.now() < deadline) {
			await sleep(BACKFILL_POLL_MS);
			status = await this.backfillStatus(id);
		}

		return status;
	}

	/** Whether HappyView's Jetstream consumer is connected, and how far behind it is (`stats:read`). */
	async jetstreamStatus(): Promise<JetstreamStatus> {
		const response = await this.request('/admin/jetstream/status', { admin: true });

		return jetstreamStatus.parse(await response.json());
	}

	/** How many events HappyView couldn't index and set aside (`dead-letters:read`). */
	async deadLetterCount(): Promise<number> {
		const response = await this.request('/admin/dead-letters/count', { admin: true });

		return deadLetterCount.parse(await response.json()).count;
	}

	/** How each script trigger ran over the last `period` (`24h`, ...), busiest first (`metrics:read`). */
	async scriptMetrics(period: string): Promise<ScriptMetrics> {
		const response = await this.request(`/admin/metrics/scripts?window=${encodeURIComponent(period)}`, { admin: true });

		return scriptMetrics.parse(await response.json());
	}

	private async request(
		path: string,
		options: { admin?: boolean; body?: object; method?: 'DELETE'; query?: QueryKeys } = {}
	) {
		const url = new URL(`${this.url}${path}`);
		const headers = new Headers();
		const session = options.admin ? this.session : undefined;

		if (options.admin && !session) {
			if (!this.apiKey) throw new Error('HappyView admin calls need HAPPYVIEW_API_KEY');
			headers.set('authorization', `Bearer ${this.apiKey}`);
		} else if (!options.admin && this.client) {
			headers.set('x-client-key', this.client.key);
			headers.set('x-client-secret', this.client.secret);
		}

		if (options.body) headers.set('content-type', 'application/json');

		const init: RequestInit = {
			method: options.method ?? (options.body ? 'POST' : 'GET'),
			headers,
			body: options.body && JSON.stringify(options.body),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		};

		let response: Response;

		try {
			// The session signs each call with its DPoP key, so it sends the request itself.
			response = await (session ? session.fetchHandler(url.href, init) : this.fetch(url, init));
		} catch (cause) {
			// Unreachable or too slow reads the same to callers as HappyView saying it's unavailable.
			throw new HappyViewError(
				503,
				`HappyView ${url.pathname}: ${cause instanceof Error ? cause.message : String(cause)}`,
				options.query
			);
		}

		if (!response.ok) {
			const detail = (await response.text()).slice(0, 300);

			throw new HappyViewError(
				response.status,
				`HappyView ${url.pathname}: HTTP ${response.status} ${detail}`,
				options.query
			);
		}

		return response;
	}
}
