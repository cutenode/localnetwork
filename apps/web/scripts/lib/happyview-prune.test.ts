import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { HappyViewClient } from '../../src/lib/server/happyview/client.ts';
import { PROJECT, readCollections } from './happyview-project.ts';
import { emptyProject, prune, prunePlan } from './happyview-prune.ts';

const SHOW = 'computer.localnetwork.show';

const SHOW_SCRIPT = `record.index:${SHOW}`;

const ROOT = 'did:plc:root';

const ACCEPTED = { root: ROOT, acceptGap: true };

describe('prunePlan', () => {
	it('lists the dashboard copies the project shadows', async () => {
		const hv = new FakeInstance();

		expect(await prunePlan(hv.client())).toEqual({ scripts: [SHOW_SCRIPT], lexicons: [SHOW] });
	});

	it('leaves out a lexicon no project file covers, such as a network one tracked from the dashboard', async () => {
		const hv = new FakeInstance();
		hv.dashboardLexicons.add('dev.keytrace.claim');

		expect((await prunePlan(hv.client())).lexicons).toEqual([SHOW]);
	});

	it('refuses while HappyView serves a script in Lua that no project file covers', async () => {
		const hv = new FakeInstance();
		hv.dashboard.set('record.index:app.bsky.graph.follow', 'lua');

		await expect(prunePlan(hv.client())).rejects.toThrow(/still serves scripts in Lua.*app\.bsky\.graph\.follow/);
	});
});

describe('emptyProject', () => {
	it("keeps the project's plugins and network lexicons, and drops its files and the settings that name them", () => {
		const dir = emptyProject(PROJECT);
		const config = parse(readFileSync(join(dir, 'happyview.toml'), 'utf8'));
		const original = parse(readFileSync(join(PROJECT, 'happyview.toml'), 'utf8'));

		expect(config).toEqual({
			happyview: original.happyview,
			interpreters: original.interpreters,
			libraries: original.libraries,
			network_lexicons: original.network_lexicons
		});
		expect(readFileSync(join(dir, 'happyview.lock'), 'utf8')).toBe(
			readFileSync(join(PROJECT, 'happyview.lock'), 'utf8')
		);
		expect(readdirSync(join(dir, 'src'))).toEqual([]);
	});
});

describe('prune', () => {
	it('frees the copies with an empty deploy, deletes lexicons before scripts, deploys again pruning Lua, then re-reads the root', async () => {
		const hv = new FakeInstance();

		await prune(hv.client(), hv.hpy, PROJECT, await prunePlan(hv.client()), ACCEPTED);

		const reads = [...readCollections(PROJECT)].map((collection) => `BACKFILL ${collection} ${ROOT}`);

		expect(reads).toContain(`BACKFILL ${SHOW} ${ROOT}`);
		expect(hv.log).toEqual([
			'deploy empty',
			`DELETE lexicon ${SHOW}`,
			`DELETE script ${SHOW_SCRIPT}`,
			'deploy project --prune-plugins',
			...reads
		]);
		expect(hv.lua).toBe(false);
	});

	it('changes nothing until losing what arrives between its deploys is accepted, and says which collections lose it', async () => {
		const hv = new FakeInstance();
		const plan = await prunePlan(hv.client());

		await expect(prune(hv.client(), hv.hpy, PROJECT, plan, { root: ROOT, acceptGap: false })).rejects.toThrow(
			new RegExp(`records of .*${SHOW}.*won't re-read them.*--accept-gap`)
		);
		expect(hv.log).toEqual([]);
	});

	it('deploys the project again without pruning when a delete fails, and removes the empty copy', async () => {
		const hv = new FakeInstance();
		hv.refuseDeletes = true;
		const plan = await prunePlan(hv.client());

		await expect(prune(hv.client(), hv.hpy, PROJECT, plan, ACCEPTED)).rejects.toThrow(/HTTP 403/);
		expect(hv.log).toEqual(['deploy empty', 'deploy project']);
		expect(hv.lua).toBe(true);
		expect(existsSync(hv.emptyDirs[0])).toBe(false);
	});

	it('deploys the project again without pruning when the pruning deploy fails', async () => {
		const hv = new FakeInstance();
		hv.failPruning = true;

		await expect(prune(hv.client(), hv.hpy, PROJECT, await prunePlan(hv.client()), ACCEPTED)).rejects.toThrow(
			'hpy failed'
		);
		expect(hv.log).toEqual([
			'deploy empty',
			`DELETE lexicon ${SHOW}`,
			`DELETE script ${SHOW_SCRIPT}`,
			'deploy project --prune-plugins failed',
			'deploy project'
		]);
	});

	it('fails when a script is still left in Lua after the prune', async () => {
		const hv = new FakeInstance();
		hv.keepCopies = true;

		await expect(prune(hv.client(), hv.hpy, PROJECT, await prunePlan(hv.client()), ACCEPTED)).rejects.toThrow(
			`HappyView still serves Lua, inert or shadowing scripts: ${SHOW_SCRIPT}`
		);
	});
});

// Helpers

/**
 * A HappyView whose deployed project serves the show script and lexicon over the dashboard's Lua copies of both, the way
 * production is after the TypeScript deploy. `hpy` deploys either the empty project or the real one. A delete is
 * refused while the project shadows its copy, as HappyView refuses it. Backfills are logged and left running.
 */
class FakeInstance {
	/** Dashboard scripts, by id, with their language. */
	readonly dashboard = new Map([[SHOW_SCRIPT, 'lua']]);
	readonly dashboardLexicons = new Set([SHOW]);
	readonly log: string[] = [];
	readonly emptyDirs: string[] = [];
	deployed = true;
	lua = true;
	refuseDeletes = false;
	/** Deletes answer 204 and keep the copy, a HappyView that drops them silently. */
	keepCopies = false;
	/** The deploy with `--prune-plugins` fails and changes nothing. */
	failPruning = false;

	readonly hpy = async (args: string[]) => {
		const dir = args[args.indexOf('-C') + 1];
		const isProject = dir === PROJECT;
		const prunes = args.includes('--prune-plugins');

		if (prunes && this.failPruning) {
			this.log.push('deploy project --prune-plugins failed');
			throw new Error('hpy failed');
		}

		if (!isProject) this.emptyDirs.push(dir);
		this.deployed = isProject;

		if (prunes) this.lua = false;
		this.log.push(`deploy ${isProject ? 'project' : 'empty'}${prunes ? ' --prune-plugins' : ''}`);
	};

	client(): HappyViewClient {
		return new HappyViewClient({
			url: 'https://hv.test',
			apiKey: 'hv_prune',
			fetch: (input, init) => this.fetch(input, init)
		});
	}

	private async fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
		const request = new Request(input, init);
		const path = decodeURIComponent(new URL(request.url).pathname);

		if (request.method === 'DELETE') return this.delete(path);

		if (path === '/admin/backfill') {
			const { collection, dids }: { collection: string; dids: string[] } = await request.json();
			this.log.push(`BACKFILL ${collection} ${dids.join(' ')}`);

			return Response.json({ id: `job-${this.log.length}`, status: 'running' }, { status: 201 });
		}

		if (path === '/admin/scripts') return Response.json(this.scripts());

		if (path === '/admin/scripts/modules') return Response.json([]);

		if (path === '/admin/lexicons')
			return Response.json(
				[...new Set([...(this.deployed ? [SHOW] : []), ...this.dashboardLexicons])].map((id) => ({
					id,
					shadows_stored: this.deployed && id === SHOW && this.dashboardLexicons.has(id)
				}))
			);

		return new Response('', { status: 404 });
	}

	private scripts() {
		const stored = [...this.dashboard].map(([id, language]) => ({
			id,
			script_type: language,
			body: '',
			path: null,
			shadows_stored: false,
			runnable: language !== 'lua' || this.lua
		}));

		if (!this.deployed) return stored;

		const project = {
			id: SHOW_SCRIPT,
			script_type: 'typescript',
			body: '',
			path: 'src/lexicons/computer/localnetwork/show.index.ts',
			shadows_stored: this.dashboard.has(SHOW_SCRIPT),
			runnable: true
		};

		return [...stored.filter(({ id }) => id !== SHOW_SCRIPT), project];
	}

	private delete(path: string): Response {
		const [, , kind, id] = path.split('/');

		if (this.refuseDeletes) return new Response('missing permission', { status: 403 });

		if (this.deployed) return Response.json({ error: 'defined by the project file' }, { status: 409 });
		this.log.push(`DELETE ${kind === 'scripts' ? 'script' : 'lexicon'} ${id}`);

		if (this.keepCopies) return new Response(null, { status: 204 });

		if (kind === 'scripts') this.dashboard.delete(id);
		else this.dashboardLexicons.delete(id);

		return new Response(null, { status: 204 });
	}
}
