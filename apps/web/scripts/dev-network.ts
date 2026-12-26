/**
 * Boots a local, spaces-enabled AT Protocol network for development:
 * a PLC directory and an alpha PDS (from @atproto/dev-env), plus the
 * Local Network root account (also the lexicon authority), staff and demo
 * accounts, published lexicons, and demo DJs, then a HappyView in Docker
 * (scripts/lib/happyview.ts) to index them, and with --group-host, group-host in
 * Docker too (scripts/lib/group-host.ts). Writes `.env.local`, including
 * HAPPYVIEW_URL and HAPPYVIEW_API_KEY.
 *
 *   pnpm dev                  # the network, group-host and the app
 *   pnpm dev:network          # the network and group-host only; then, in another terminal: pnpm dev:app
 */
import { spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { asDid, AtpAgent } from '@atproto/api';
import { TID } from '@atproto/common-web';
import { capabilitiesFor, isWriter } from '../src/lib/capabilities.ts';
import { mockNetworkUtilities, TestPds, TestPlc } from '@atproto/dev-env';
import { USERINPUT } from '../src/lib/bug-report.ts';
import { LEXICON_DOCS, publishLexicons, validateRecord } from '../src/lib/server/atproto/lexicons.ts';
import { AgentRepoClient, memberSpacePolicy } from '../src/lib/server/atproto/repo-client.ts';
import { BSKY_PROFILE, CALENDAR_EVENT, COLLECTION, EPK_CONTENT_KEY, SPACE_TYPE } from '../src/lib/nsid.ts';
import { sampleReport } from '../src/lib/mix/sample.ts';
import { HappyViewClient } from '../src/lib/server/happyview/client.ts';
import { performerUri } from '../src/lib/server/performer-uri.ts';
import { cityKey } from '../src/lib/server/services/city-points.ts';
import { eventRecord, showRecord } from '../src/lib/server/services/shows.ts';
import { startGroupHost } from './lib/group-host.ts';
import { checkDocker, startHappyView } from './lib/happyview.ts';
import {
	DEMO_CITY_POINTS,
	DEMO_DJ_PICKS,
	DEMO_DJ_PLAYLISTS,
	DEMO_DJ_PROFILE,
	DEMO_DJ_PROFILES,
	DEMO_PROFILE,
	DEMO_PROMOTER_PROFILE,
	DEMO_DJ_SETS,
	DEMO_DJS,
	DEMO_EPKS,
	DEMO_FOLLOWS,
	DEMO_LISTED_DJ,
	DEMO_PEOPLE,
	DEMO_SHOWS
} from './seed-data.ts';

const PLC_PORT = Number(process.env.DEV_PLC_PORT ?? 2582);

const PDS_PORT = Number(process.env.DEV_PDS_PORT ?? 2583);

const GROUP_HOST_PORT = Number(process.env.DEV_GROUP_HOST_PORT ?? 2584);

const DB_PATH = process.env.DEV_DB_PATH ?? 'data/dev.db';

const ENV_FILE = process.env.DEV_ENV_FILE ?? '.env.local';

/** With --app, also start the SvelteKit dev server wired to this network (`pnpm dev`, and Playwright). */
const START_APP = process.argv.includes('--app');

/** With --production as well, the app is the production build in build/ instead (used by Lighthouse). */
const PRODUCTION = process.argv.includes('--production');

/**
 * With --group-host, also run group-host (`pnpm dev` and `pnpm dev:network`). Its first run builds it from source, so
 * the e2e tests, Lighthouse and the Docker test, which nothing of group-host's reaches yet, leave it out.
 */
const GROUP_HOST = process.argv.includes('--group-host');

const APP_PORT = Number(process.env.PORT ?? 5173);

const ROOT = { handle: 'localnetwork.test', email: 'root@localnetwork.test', password: 'root-pass' };

/** What every demo DJ and demo person is: seed-data.test.ts holds each of them to a profile. */
const DJ_NOTE = 'DJ with a profile in Find DJs';

const ACCOUNTS = [
	{ handle: 'ada.test', password: 'ada-pass', displayName: 'Ada', note: 'admin (ADMIN_DIDS)' },
	{
		handle: 'milo.test',
		password: 'milo-pass',
		displayName: 'Milo',
		note: 'regular account; make them a moderator in Staff'
	},
	{
		handle: 'neon.test',
		password: 'neon-pass',
		displayName: 'Neon',
		note: 'DJ with a profile in Find DJs who takes inquiries; has three sets, three shows and three press kits'
	},
	{
		handle: 'pat.test',
		password: 'pat-pass',
		displayName: 'Pat',
		note: 'promoter with a profile; follows neon.test'
	},
	...DEMO_DJS.map((dj) => ({
		handle: dj.handle,
		password: dj.password,
		displayName: DEMO_DJ_PROFILES.find(({ handle }) => handle === dj.handle)!.profile.basics.name,
		note: `${DJ_NOTE}; has ${dj.sets.length} sets`
	})),
	...DEMO_PEOPLE.map((person) => ({ ...person, note: DJ_NOTE })),
	{
		handle: DEMO_LISTED_DJ.handle,
		password: DEMO_LISTED_DJ.password,
		displayName: DEMO_LISTED_DJ.displayName,
		note: 'DJ listed in Find DJs; takes inquiries'
	}
];

const log = (message: string) => console.log(`\x1b[35m▸\x1b[0m ${message}`);

async function main() {
	// The PDS's better-sqlite3 is built for the Node that ran `pnpm install`, which engineStrict holds to
	// .node-version's major (engines.node), but nothing checks the Node a script runs on, so another major
	// crashes deep in the PDS.
	const nodeVersion = readFileSync(new URL('../../../.node-version', import.meta.url), 'utf8').trim();
	const isNodeVersion = process.versions.node.split('.')[0] === nodeVersion.split('.')[0];

	if (!isNodeVersion) {
		console.error(
			`This repo runs on Node.js ${nodeVersion} (.node-version), not ${process.version}. Run \`fnm use\` at the repo root, then try again.`
		);
		process.exit(1);
	}

	// First, so a missing Docker fails right away with what to do instead of after the seeding.
	await checkDocker().catch((error) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});

	rmSync(DB_PATH, { force: true });
	rmSync(`${DB_PATH}-wal`, { force: true });
	rmSync(`${DB_PATH}-shm`, { force: true });

	const plc = await TestPlc.create({ port: PLC_PORT });
	log(`PLC directory  ${plc.url}`);

	const pds = await TestPds.create({
		port: PDS_PORT,
		hostname: 'localhost',
		didPlcUrl: plc.url,
		enableDidDocWithSession: true,
		inviteRequired: false
	});

	mockNetworkUtilities([pds]);
	log(`PDS (spaces)   ${pds.url}`);

	const rootDid = (await pds.getAgent().com.atproto.server.createAccount(ROOT)).data.did;
	// The root account is the lexicon authority for computer.localnetwork.* (in
	// production that is a `_lexicon` DNS TXT record). The PDS reads this
	// setting on every resolution, so it can be pointed at the new account.
	pds.ctx.cfg.lexicon.didAuthority = asDid(rootDid);
	const root = { did: rootDid };

	const rootAgent = new AtpAgent({ service: pds.url });
	await rootAgent.login({ identifier: ROOT.handle, password: ROOT.password });
	await publishLexicons(rootAgent);
	log(`Published ${LEXICON_DOCS.length} lexicons from ${ROOT.handle}`);

	// A stand-in for Local Network's board on userinput.app, so signed-in bug reports post here.
	const { data: userinputSpace } = await rootAgent.com.atproto.repo.createRecord({
		repo: rootDid,
		collection: USERINPUT.space,
		record: {
			$type: USERINPUT.space,
			name: 'Local Network',
			tags: [
				{ value: 'bug', label: 'Bug' },
				{ value: 'web', label: 'Web' }
			],
			createdAt: new Date().toISOString()
		}
	});

	const dids: Record<string, string> = {};

	for (const account of ACCOUNTS) {
		const agent = new AtpAgent({ service: pds.url });

		await agent.createAccount({
			handle: account.handle,
			email: `${account.handle}@example.test`,
			password: account.password
		});

		dids[account.handle] = agent.assertDid;
		// A Bluesky display name, which verifying an account in Staff → Verifications needs.
		await agent.com.atproto.repo.putRecord({
			repo: agent.assertDid,
			collection: BSKY_PROFILE,
			rkey: 'self',
			record: { $type: BSKY_PROFILE, displayName: account.displayName }
		});
	}

	// neon.test's own records, as locallibrary would publish them: library stats, Picks, shared playlists and recent sets.
	const neon = new AtpAgent({ service: pds.url });
	await neon.login({ identifier: 'neon.test', password: 'neon-pass' });
	await neon.com.atproto.repo.putRecord({
		repo: dids['neon.test'],
		collection: 'computer.localnetwork.dj.profile',
		rkey: 'self',
		record: DEMO_DJ_PROFILE
	});
	await neon.com.atproto.repo.putRecord({
		repo: dids['neon.test'],
		collection: COLLECTION.djPicks,
		rkey: 'self',
		record: DEMO_DJ_PICKS
	});

	for (const [rkey, record] of Object.entries(DEMO_DJ_PLAYLISTS))
		await neon.com.atproto.repo.putRecord({ repo: dids['neon.test'], collection: COLLECTION.djPlaylist, rkey, record });
	const profiled = new Date().toISOString();

	// pat.test's profile, a promoter's, so they can send inquiries and plan.
	const pat = new AtpAgent({ service: pds.url });
	await pat.login({ identifier: 'pat.test', password: 'pat-pass' });
	await pat.com.atproto.repo.putRecord({
		repo: dids['pat.test'],
		collection: COLLECTION.profile,
		rkey: 'self',
		record: validateRecord(COLLECTION.profile, { ...DEMO_PROMOTER_PROFILE, createdAt: profiled, updatedAt: profiled })
	});

	// kestrel.test's profile, and the root's listing of them in Find DJs, as staff would list them.
	const kestrel = new AtpAgent({ service: pds.url });
	await kestrel.login({ identifier: DEMO_LISTED_DJ.handle, password: DEMO_LISTED_DJ.password });
	await kestrel.com.atproto.repo.putRecord({
		repo: dids[DEMO_LISTED_DJ.handle],
		collection: COLLECTION.profile,
		rkey: 'self',
		record: validateRecord(COLLECTION.profile, { ...DEMO_LISTED_DJ.profile, createdAt: profiled, updatedAt: profiled })
	});

	/** Lists `handle` in Find DJs, as staff would. */
	const list = (handle: string) =>
		rootAgent.com.atproto.repo.putRecord({
			repo: root.did,
			collection: COLLECTION.listingProfile,
			rkey: dids[handle],
			record: validateRecord(COLLECTION.listingProfile, { subject: dids[handle], createdAt: profiled })
		});

	await list(DEMO_LISTED_DJ.handle);

	// The root's points for the demo profiles' cities, as the city search writes them, which distance search reads.
	for (const { city, point } of DEMO_CITY_POINTS)
		await rootAgent.com.atproto.repo.putRecord({
			repo: root.did,
			collection: COLLECTION.city,
			rkey: cityKey(city),
			record: validateRecord(COLLECTION.city, {
				address: city,
				geo: { latitude: String(point.latE6 / 1e6), longitude: String(point.lngE6 / 1e6) },
				source: 'geonames',
				createdAt: profiled
			})
		});

	// The other DJs' profiles, each listed too.
	for (const { handle, profile } of DEMO_DJ_PROFILES) {
		const agent = new AtpAgent({ service: pds.url });
		await agent.login({
			identifier: handle,
			password: ACCOUNTS.find((account) => account.handle === handle)!.password
		});
		await agent.com.atproto.repo.putRecord({
			repo: dids[handle],
			collection: COLLECTION.profile,
			rkey: 'self',
			record: validateRecord(COLLECTION.profile, { ...profile, createdAt: profiled, updatedAt: profiled })
		});
		await list(handle);
	}

	// HappyView isn't running yet, so it reads these sets through backfill below, and again when the app first
	// syncs its scripts, as it would for older ones.
	const djs: { handle: string; agent: AtpAgent; sets: { title?: string }[] }[] = [
		{ handle: 'neon.test', agent: neon, sets: DEMO_DJ_SETS }
	];

	for (const dj of DEMO_DJS) {
		const agent = new AtpAgent({ service: pds.url });
		await agent.login({ identifier: dj.handle, password: dj.password });
		djs.push({ handle: dj.handle, agent, sets: dj.sets });
	}

	/** neon.test's sets by title, for their first mix to link the one it records. */
	const neonSets = new Map<string, { uri: string; cid: string }>();

	for (const dj of djs) {
		for (const set of dj.sets) {
			const { data: created } = await dj.agent.com.atproto.repo.createRecord({
				repo: dids[dj.handle],
				collection: COLLECTION.djSet,
				record: validateRecord(COLLECTION.djSet, { ...set, createdAt: new Date().toISOString() })
			});

			if (dj.handle === 'neon.test' && set.title) neonSets.set(set.title, { uri: created.uri, cid: created.cid });
		}
	}

	log(`Seeded neon.test's profile, dj.profile and ${djs.reduce((sum, dj) => sum + dj.sets.length, 0)} dj.set records`);

	// A tracklist on neon.test's first mix: the sample report, in their own repo. The mix also links their set of the
	// same name, so the mix and the set's page link each other. Then their profile on the site, at /@neon.test, listed.
	const { data: report } = await neon.com.atproto.repo.uploadBlob(
		new TextEncoder().encode(JSON.stringify(sampleReport)),
		{
			encoding: 'application/json'
		}
	);

	const tracklist = {
		$type: 'blob',
		ref: { $link: report.blob.ref.toString() },
		mimeType: report.blob.mimeType,
		size: report.blob.size
	};

	const neonMixes = DEMO_PROFILE.performer?.mixes?.map((mix, i) =>
		i === 0 ? { ...mix, tracklist, set: neonSets.get(mix.title) } : mix
	);

	await neon.com.atproto.repo.putRecord({
		repo: dids['neon.test'],
		collection: COLLECTION.profile,
		rkey: 'self',
		record: validateRecord(COLLECTION.profile, {
			...DEMO_PROFILE,
			performer: JSON.parse(JSON.stringify({ ...DEMO_PROFILE.performer, mixes: neonMixes })),
			createdAt: profiled,
			updatedAt: profiled
		})
	});
	await list('neon.test');
	log(`Seeded ${DEMO_DJ_PROFILES.length + 2} DJ profiles, each listed in Find DJs`);

	const rootClient = new AgentRepoClient(root.did, rootAgent);
	const neonClient = new AgentRepoClient(dids['neon.test'], neon);
	const neonUri = performerUri(root.did, { kind: 'dj', did: dids['neon.test'] });
	const now = new Date().toISOString();

	// neon.test's own space, which the site starts the first time they need it: people ask to see their press kits
	// through it. Written as the site writes one: the space under the root, its listing status, their person record and
	// membership, the performer record naming them, and their backstage under the same key, which they read and write.
	const neonKey = TID.nextStr();

	const neonSpace = await rootClient.createSpace({
		spaceType: SPACE_TYPE.performer,
		skey: neonKey,
		policy: memberSpacePolicy()
	});

	const neonCapabilities = capabilitiesFor('performer', 'member');

	await rootClient.applySpaceWrites(neonSpace, [
		{
			action: 'create',
			collection: COLLECTION.listingStatus,
			rkey: 'self',
			record: validateRecord(COLLECTION.listingStatus, {
				listed: false,
				createdBy: dids['neon.test'],
				createdAt: now
			})
		},
		{
			action: 'create',
			collection: COLLECTION.person,
			rkey: dids['neon.test'],
			record: validateRecord(COLLECTION.person, {
				subject: dids['neon.test'],
				role: 'member',
				capabilities: neonCapabilities,
				hidden: false,
				via: 'created',
				createdAt: now,
				updatedAt: now
			})
		},
		{
			action: 'create',
			collection: COLLECTION.performer,
			rkey: 'self',
			record: validateRecord(COLLECTION.performer, {
				subject: { $type: `${COLLECTION.performer}#dj`, did: dids['neon.test'] },
				createdAt: now,
				updatedAt: now
			})
		}
	]);

	await rootClient.putMember({
		space: neonSpace,
		did: dids['neon.test'],
		read: true,
		write: isWriter(neonCapabilities)
	});

	const neonBackstage = await rootClient.createSpace({
		spaceType: SPACE_TYPE.backstage,
		skey: neonKey,
		policy: memberSpacePolicy()
	});

	await rootClient.putMember({ space: neonBackstage, did: dids['neon.test'], read: true, write: true });

	// neon.test's press kits, written as the site writes them: a space per press kit under the root, which neon.test
	// reads and only the root writes, the private part in it, then the public record.

	for (const epk of DEMO_EPKS) {
		const rkey = TID.nextStr();
		const space = await rootClient.createSpace({ spaceType: SPACE_TYPE.epk, skey: rkey, policy: memberSpacePolicy() });

		await rootClient.putMember({ space, did: dids['neon.test'], read: true, write: false });
		await rootClient.putSpaceRecord({
			space,
			collection: COLLECTION.epkContent,
			rkey: EPK_CONTENT_KEY,
			record: validateRecord(COLLECTION.epkContent, { ...epk.content, updatedAt: now })
		});
		await rootClient.putRecord({
			collection: COLLECTION.epk,
			rkey,
			record: validateRecord(COLLECTION.epk, {
				performer: neonUri,
				title: epk.title,
				headline: epk.headline,
				bio: epk.bio,
				mixes: epk.publicMixes.map((index) => DEMO_PROFILE.performer!.mixes![index]),
				access: epk.access,
				createdAt: now,
				updatedAt: now
			})
		});
	}

	log(`Seeded ${DEMO_EPKS.length} press kits for neon.test`);

	// neon.test's shows, written the way the announce form writes them: the calendar event, then the show pointing at it.
	for (const { days, show } of DEMO_SHOWS) {
		const input = {
			...show,
			date: new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10),
			cancelled: !!show.cancelled
		};

		const rkey = TID.nextStr();
		const event = validateRecord(CALENDAR_EVENT, eventRecord(input));
		const ref = await neonClient.putRecord({ collection: CALENDAR_EVENT, rkey, record: event });
		const record = validateRecord(COLLECTION.show, showRecord(neonUri, ref));
		await neonClient.putRecord({ collection: COLLECTION.show, rkey, record });
	}

	for (const { handle, dj } of DEMO_FOLLOWS) {
		const agent = new AtpAgent({ service: pds.url });
		await agent.login({
			identifier: handle,
			password: ACCOUNTS.find((account) => account.handle === handle)!.password
		});
		await agent.com.atproto.repo.createRecord({
			repo: dids[handle],
			collection: COLLECTION.follow,
			record: validateRecord(COLLECTION.follow, {
				subject: performerUri(root.did, { kind: 'dj', did: dids[dj] }),
				createdAt: now
			})
		});
	}

	log(`Seeded ${DEMO_SHOWS.length} shows and ${DEMO_FOLLOWS.length} follows`);

	const happyView = await startHappyView({
		plcUrl: plc.url,
		pdsUrl: pds.url,
		rootDid: root.did,
		userinputSpace: userinputSpace.uri
	});

	log(`HappyView      ${happyView.url}`);

	const groupHost = GROUP_HOST
		? await startGroupHost({ plcUrl: plc.url, pdsUrl: pds.url, port: GROUP_HOST_PORT })
		: undefined;

	if (groupHost) log(`group-host     ${groupHost.url}`);

	const directory = new HappyViewClient(happyView);

	// What HappyView keeps, read before the app starts: the app keeps the root's press kits for a minute, so one it read
	// before this finished would leave them off its pages that long.
	const unread = await backfill(directory, [
		{ collection: COLLECTION.djProfile, did: dids['neon.test'] },
		{ collection: COLLECTION.djPicks, did: dids['neon.test'] },
		{ collection: COLLECTION.djPlaylist, did: dids['neon.test'] },
		...['neon.test', DEMO_LISTED_DJ.handle, 'pat.test', ...DEMO_DJ_PROFILES.map(({ handle }) => handle)].map(
			(handle) => ({
				collection: COLLECTION.profile,
				did: dids[handle]
			})
		),
		{ collection: COLLECTION.listingProfile, did: root.did },
		...djs.map(({ handle }) => ({ collection: COLLECTION.djSet, did: dids[handle] })),
		{ collection: COLLECTION.epk, did: root.did },
		{ collection: COLLECTION.show, did: dids['neon.test'] },
		{ collection: CALENDAR_EVENT, did: dids['neon.test'] },
		// The root's calendar events are the public copies of listed party events.
		{ collection: CALENDAR_EVENT, did: root.did },
		...DEMO_FOLLOWS.map(({ handle }) => ({ collection: COLLECTION.follow, did: dids[handle] }))
	]);

	// No NODE_ENV: Vite applies it from .env files, so `pnpm build` would ship
	// Svelte's dev runtime. `vite dev` defaults to development on its own.
	const vars = {
		PUBLIC_URL: `http://127.0.0.1:${APP_PORT}`,
		DATABASE_PATH: DB_PATH,
		ROOT_IDENTIFIER: root.did,
		// Space methods refuse app passwords, so the root signs in with its account password.
		ROOT_PASSWORD: ROOT.password,
		ROOT_SERVICE: pds.url,
		ADMIN_DIDS: dids['ada.test'],
		PLC_URL: plc.url,
		HANDLE_RESOLVER_URL: pds.url,
		HAPPYVIEW_URL: happyView.url,
		HAPPYVIEW_API_KEY: happyView.apiKey,
		USERINPUT_SPACE: userinputSpace.uri,
		SYNC_POLL_INTERVAL_MS: '10000',
		GEOCODER: process.env.GEOCODER ?? 'open-meteo',
		// Bluesky's labeler isn't on this network's PLC, and its accounts aren't Bluesky's to label.
		MODERATION_LABELER: 'none',
		LOG_LEVEL: process.env.LOG_LEVEL ?? 'debug'
	};

	if (ENV_FILE) {
		const lines = Object.entries(vars).map(([key, value]) => `${key}=${value}`);
		writeFileSync(
			ENV_FILE,
			['# Written by `pnpm dev` and `pnpm dev:network`. Regenerated on every run.', ...lines, ''].join('\n')
		);
		log(`Wrote ${ENV_FILE}`);
	}

	console.log('\n  Accounts (sign in with the handle; the PDS asks for the password):');
	console.log(`    ${ROOT.handle.padEnd(20)} ${root.did}  root account`);

	for (const account of ACCOUNTS) {
		console.log(
			`    ${account.handle.padEnd(20)} ${dids[account.handle]}  ${account.password.padEnd(14)} ${account.note}`
		);
	}

	const next = START_APP ? 'Open' : 'Now run `pnpm dev:app` and open';

	console.log(
		`\n  ${next} http://127.0.0.1:${APP_PORT}\n  Ctrl-C stops the network (all data is in-memory/temporary).\n`
	);

	// The production build only reaches this network's loopback PDS and PLC with the SSRF guard off.
	// adapter-node takes a request to be https unless PROTOCOL_HEADER's header says otherwise, so a
	// form posted from http://127.0.0.1 (signing in) fails SvelteKit's CSRF check without
	// `X-Forwarded-Proto: http`, which scripts/lighthouse.ts sends while it signs in.
	const production = {
		NODE_ENV: 'production',
		HOST: '127.0.0.1',
		PROTOCOL_HEADER: 'x-forwarded-proto',
		ALLOW_PRIVATE_NETWORK: 'true'
	};

	const app = START_APP
		? spawn(PRODUCTION ? process.execPath : 'pnpm', PRODUCTION ? ['build'] : ['exec', 'vite', 'dev'], {
				stdio: 'inherit',
				env: { ...process.env, ...vars, ...(PRODUCTION && production), PORT: String(APP_PORT) }
			})
		: undefined;

	let stopping = false;

	const shutdown = async () => {
		if (stopping) return;
		stopping = true;
		setTimeout(() => process.exit(0), 5_000).unref();
		app?.kill('SIGTERM');
		// HappyView first: stopping it also stops its firehose subscription before the PDS goes away.
		await Promise.allSettled([happyView.stop(), groupHost?.stop(), pds.close(), plc.close()]);
		process.exit(0);
	};

	process.on('SIGINT', () => void shutdown());
	process.on('SIGTERM', () => void shutdown());
	// Without the app the end-to-end tests would wait out their start-up timeout.
	app?.on('exit', () => void shutdown());

	// The end-to-end tests start on this line, so it waits for every job and for the app to answer.
	if (unread.length) return console.error(`HappyView didn't read every demo record: ${unread.join(', ')}`);

	const answers = () =>
		fetch(`http://127.0.0.1:${APP_PORT}/healthz`).then(
			({ ok }) => ok,
			() => false
		);

	if (app) while (!(await answers())) await sleep(1_000);
	log('HappyView has the demo DJ records, press kits, shows, calendar events and follows');
}

type SeededRepo = { collection: string; did: string };

/**
 * HappyView hears of the seeded records only through a backfill: this has it read `repos`, a job per collection, in
 * order, and says which collections' jobs didn't complete. Profiles and listings come first, since the other records'
 * scripts check them.
 */
async function backfill(client: HappyViewClient, repos: SeededRepo[]) {
	const unread: string[] = [];

	for (const [collection, seeded] of Map.groupBy(repos, (repo) => repo.collection)) {
		const jobs = await client.backfill(collection, [...new Set(seeded.map((repo) => repo.did))]);

		if (!jobs) unread.push(`${collection} (refused)`);

		for (const job of jobs ?? []) {
			const status = await client.awaitBackfill(job, 30_000);

			if (status !== 'completed') unread.push(`${collection} (${status ?? 'gone'})`);
		}
	}

	return unread;
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
