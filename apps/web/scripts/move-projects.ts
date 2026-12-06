/**
 * Moves the root's last projects onto performers, once, right after the release that removes projects (LOC-365): each
 * solo project's DJ gets their own performer space, the project's URI goes in its `formerly`, and a public
 * `computer.localnetwork.performer.formerly` record keyed by the old address sends /projects/<slug> on. A project the
 * run can't turn into a DJ (a group project, or one whose DJ isn't known) is skipped and kept, with a warning. The
 * project's fields go on its DJ's profile, and press kits, shows, follows, planner saves and booking threads that named
 * the project are rewritten, where this run can write them. Press kit requests and drafts are copied with the photos a
 * draft names, or listed. An active project's DJ is listed in Find DJs if they aren't yet. DJs' profiles that still
 * show what their fees cost are listed, and with a DJ's session their amounts move into their booking details. Open
 * project requests are turned down with a note, the whole project goes to a JSON file with its mixes for LOC-755 and
 * the bytes of the tracklists and any other blob the project names, which its PDS drops with the project, and only once
 * that file is saved is the project record deleted, last. A second run finds the work done and writes nothing. Without
 * a DJ's session, nothing is written while their profile, as the directory has it, lacks one of the project's fields.
 *
 *   ROOT_IDENTIFIER=… ROOT_PASSWORD=… HAPPYVIEW_URL=… DATABASE_PATH=… pnpm projects:move --mixes <file> [--apply]
 *
 * A dry run (the default) only prints what it would do, and refuses to send a PDS anything that writes. ROOT_PASSWORD
 * is the account's own password, since an app password's session can't read the photos drafts name. DATABASE_PATH is
 * a copy of the app's SQLite database restored from a backup (see the README's Moving projects), opened read-only for
 * the space records the site synced (requests, press kit requests, drafts, booking threads). --mixes names the file the
 * moved projects are saved to, which an apply run adds to. MOVE_SESSIONS adds sessions (`identifier:password,…`) whose
 * own profile, follows, shows, planner and booking threads the run rewrites too. Those are account passwords as well:
 * an app password's session can't open a space, so that account's planner and threads are listed instead. Whatever
 * else names the project, and every profile field it can't write, is listed as left as is.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { AtpAgent } from '@atproto/api';
import { TID } from '@atproto/common-web';
import { z } from 'zod';
import { SpaceCredentialManager } from '../src/lib/server/atproto/credentials.ts';
import { IdentityResolver } from '../src/lib/server/atproto/identity.ts';
import { AgentRepoClient, AgentRootClient, type RepoClient } from '../src/lib/server/atproto/repo-client.ts';
import { HappyViewClient } from '../src/lib/server/happyview/client.ts';
import { silentLogger } from '../src/lib/server/logger.ts';
import { type MovedMixes, moveProjects, type PublicRecord, report } from './lib/move-projects.ts';
import { pdsBlob } from './lib/pds-blob.ts';
import { readOnlyFetch } from './lib/read-only-fetch.ts';
import { sessionPairs } from './lib/session-pairs.ts';
import { syncedRecords } from './lib/site-copy.ts';

if (existsSync('.env')) process.loadEnvFile('.env');

const { values } = parseArgs({ options: { apply: { type: 'boolean', default: false }, mixes: { type: 'string' } } });

const refuse = (message: string): never => {
	console.error(`${message} (see the header of scripts/move-projects.ts).`);
	process.exit(1);
};

const env = (name: string) => process.env[name] || refuse(`Set ${name}`);

// The mixes file keeps the only copy of each project the run deletes, so where it goes is the caller's to say: a
// relative default would land wherever the run started.
const mixesFile = values.mixes || refuse('Name the file the moved projects are saved to with --mixes <file>');

const identity = new IdentityResolver({
	plcUrl: process.env.PLC_URL ?? 'https://plc.directory',
	handleResolverUrl: process.env.HANDLE_RESOLVER_URL,
	allowPrivateNetwork: false,
	logger: silentLogger
});

/** A session for `identifier`, at its own PDS. A dry run's can't write there, whatever the run does. */
async function signIn(identifier: string, password: string) {
	const did = await identity.resolveIdentifier(identifier);
	const { pds } = await identity.resolve(did);
	const agent = new AtpAgent({ service: pds, fetch: values.apply ? fetch : readOnlyFetch(fetch) });
	await agent.login({ identifier: did, password });

	return { did, pds, agent };
}

const root = await signIn(env('ROOT_IDENTIFIER'), env('ROOT_PASSWORD'));

const rootClient = new AgentRootClient(root.did, root.agent);

const credentials = new SpaceCredentialManager({ source: async () => rootClient, identity, logger: silentLogger });

const sessions = new Map<string, RepoClient>();

for (const { identifier, password } of sessionPairs(process.env.MOVE_SESSIONS ?? '')) {
	const session = await signIn(identifier, password);
	sessions.set(session.did, new AgentRepoClient(session.did, session.agent));
}

const index = new DatabaseSync(env('DATABASE_PATH'), { readOnly: true });

const happyView = new HappyViewClient({ url: env('HAPPYVIEW_URL') });

/** Everyone who signed in to the site, whose public records HappyView is asked for. */
const accounts = [
	root.did,
	...index
		.prepare('SELECT did FROM account')
		.all()
		.map((row) => String(row.did))
];

async function publicRecords(collection: string): Promise<PublicRecord[]> {
	const found: PublicRecord[] = [];

	for (const did of new Set(accounts))
		for (let cursor: string | undefined, first = true; first || cursor; first = false) {
			const page = await happyView.query('listRecords', { actor: did, collection, limit: 100, cursor });
			found.push(...page.records.map(({ uri, value }) => ({ did, collection, rkey: uri.split('/').at(-1)!, value })));
			cursor = page.records.length ? page.cursor : undefined;
		}

	return found;
}

/** A blob in `repo`'s repo in `space`, which their PDS serves only for the root's space credential (see app.ts). */
async function spaceBlob(space: string, repo: string, cid: string) {
	const response = await credentials.request({
		space,
		service: (await identity.resolve(repo)).pds,
		audience: repo,
		nsid: 'com.atproto.space.getBlob',
		params: { space, repo, cid }
	});

	return new Uint8Array(await response.arrayBuffer());
}

/** The moved projects' mixes, merged into any an earlier run saved. A write that fails throws, so no project goes. */
function saveMixes(mixes: MovedMixes) {
	const earlier = existsSync(mixesFile) ? JSON.parse(readFileSync(mixesFile, 'utf8')) : {};
	writeFileSync(mixesFile, `${JSON.stringify({ ...earlier, ...mixes }, null, '\t')}\n`);
	console.log(`Saved the moved projects' mixes to ${mixesFile} for LOC-755.`);
}

const result = await moveProjects(
	{
		root: rootClient,
		sessions,
		spaceRecords: async (space) => syncedRecords(index, space),
		publicRecords,
		now: () => new Date().toISOString(),
		newKey: () => TID.nextStr(),
		rootBlob: (cid) => pdsBlob(root.pds, root.did, cid),
		spaceBlob,
		saveMixes: async (mixes) => saveMixes(mixes)
	},
	{ apply: values.apply }
);

for (const line of report(result, values.apply)) console.log(line);

const { newest } = z
	.object({ newest: z.string().nullable() })
	.parse(index.prepare('SELECT max(indexed_at) AS newest FROM space_record').get());

console.log(`The site's copy last took in a space record at ${newest ?? 'no time it says'}.`);

index.close();
