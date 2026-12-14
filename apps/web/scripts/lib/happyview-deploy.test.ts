import { describe, expect, it } from 'vitest';
import { HappyViewClient } from '../../src/lib/server/happyview/client.ts';
import { deploy, type Finding } from './happyview-deploy.ts';
import { PROJECT } from './happyview-project.ts';

const FOLLOW_SCRIPT = { id: 'record.index:app.bsky.graph.follow', body: 'export default async function handle() {}' };

const PROFILE_SCRIPT = { id: 'record.index:app.bsky.actor.profile', body: 'export default async function handle() {}' };

describe('deploy', () => {
	it('uploads each dashboard script as TypeScript, then deploys the project, then checks, and passes when HappyView serves them and the root answers', async () => {
		const hv = new FakeAdmin();

		const findings = await hv.runDeploy([FOLLOW_SCRIPT, PROFILE_SCRIPT]);

		expect(hv.saved).toEqual([
			{ ...FOLLOW_SCRIPT, script_type: 'typescript' },
			{ ...PROFILE_SCRIPT, script_type: 'typescript' }
		]);
		expect(hv.log).toEqual([
			`upload ${FOLLOW_SCRIPT.id}`,
			`upload ${PROFILE_SCRIPT.id}`,
			`hpy happyview deploy --yes -C ${PROJECT}`,
			'read scripts'
		]);
		expect(errors(findings)).toEqual([]);
		expect(findings.map(({ message }) => message)).toContainEqual(
			expect.stringMatching(/^HappyView serves 1 project script and 2 dashboard scripts, version [0-9a-f]{64}$/)
		);
	});

	it('leaves the project as it is when an upload fails', async () => {
		const hv = new FakeAdmin();
		hv.upload = () => Response.json({ error: 'InsufficientPermissions: scripts:manage' }, { status: 403 });

		await expect(hv.runDeploy([FOLLOW_SCRIPT])).rejects.toThrow(/HTTP 403/);
		expect(hv.log).toEqual([`upload ${FOLLOW_SCRIPT.id}`]);
	});

	it('warns about scripts left in Lua and dashboard copies under project files while Lua still runs them', async () => {
		const hv = new FakeAdmin();
		hv.stored.set(SHOW_SCRIPT.id, { ...SHOW_SCRIPT, shadows_stored: true });
		hv.stored.set(FOLLOW_SCRIPT.id, { ...dashboard(FOLLOW_SCRIPT), script_type: 'lua' });

		const findings = await hv.runDeploy([]);

		expect(errors(findings)).toEqual([]);
		expect(findings.flatMap(({ level, message }) => (level === 'warning' ? [message] : []))).toEqual([
			`1 script is still in Lua: ${FOLLOW_SCRIPT.id}`,
			`1 project script shadows a dashboard copy, which answers again if the file goes: ${SHOW_SCRIPT.id}`
		]);
	});

	it('fails once no installed interpreter runs a script left in Lua', async () => {
		const hv = new FakeAdmin();
		hv.stored.set(FOLLOW_SCRIPT.id, { ...dashboard(FOLLOW_SCRIPT), script_type: 'lua', runnable: false });

		expect(errors(await hv.runDeploy([]))).toEqual([`No installed interpreter runs ${FOLLOW_SCRIPT.id}`]);
	});

	it('reports lexicons not yet published, and fails on one published automatically that is behind', async () => {
		const hv = new FakeAdmin();
		hv.publishing = [
			{ nsid: 'computer.localnetwork.show', status: 'no_rule', auto_publish: false },
			{ nsid: 'computer.localnetwork.listing', status: 'current', auto_publish: true },
			{ nsid: 'computer.localnetwork.follow', status: 'outdated', auto_publish: true }
		];

		const findings = await hv.runDeploy([]);

		expect(findings).toContainEqual({
			level: 'notice',
			message: 'Lexicon publishing: 1 no_rule, 1 current, 1 outdated'
		});
		expect(errors(findings)).toEqual(['computer.localnetwork.follow is published automatically but is outdated']);
	});

	it("fails loudly when the queries can't read ROOT_DID, or it names an account with no performers", async () => {
		const unset = new FakeAdmin();
		unset.stats = () =>
			Response.json({ error: 'InternalServerError', message: 'ROOT_DID is not set' }, { status: 500 });
		const elsewhere = new FakeAdmin();
		elsewhere.stats = () => Response.json({ ...STATS, total: 0 });

		expect(errors(await unset.runDeploy([]))).toEqual([
			expect.stringMatching(/^getStats failed, as it does while ROOT_DID is unset .*HTTP 500/)
		]);
		expect(errors(await elsewhere.runDeploy([]))).toEqual([
			expect.stringMatching(/^getStats answers no performers, so ROOT_DID names the wrong account/)
		]);
	});

	it('fails a check the key has no permission for, and still runs the others', async () => {
		const hv = new FakeAdmin();
		hv.publishingAnswer = () => Response.json({ error: 'InsufficientPermissions: lexicons:read' }, { status: 403 });

		const findings = await hv.runDeploy([]);

		expect(errors(findings)).toEqual([expect.stringMatching(/^Couldn't check lexicon publishing: .*HTTP 403/)]);
		expect(findings).toContainEqual({
			level: 'notice',
			message: "getStats answers with the root's 1 listed performer"
		});
	});
});

// Helpers

type StoredScript = {
	id: string;
	script_type: string;
	body: string;
	path: string | null;
	shadows_stored: boolean;
	runnable: boolean;
};

/** A handler the deployed project serves. */
const SHOW_SCRIPT: StoredScript = {
	id: 'record.index:computer.localnetwork.show',
	script_type: 'typescript',
	body: "import { rootDid } from '../../../lib/env';",
	path: 'src/lexicons/computer/localnetwork/show.index.ts',
	shadows_stored: false,
	runnable: true
};

/** What getStats answers for a root that lists one DJ. */
const STATS = { total: 1, djs: 1, cityCount: 1, genres: [], cities: [] };

/** A healthy TypeScript script saved in the dashboard. */
const dashboard = (script: { id: string; body: string }): StoredScript => ({
	...script,
	script_type: 'typescript',
	path: null,
	shadows_stored: false,
	runnable: true
});

const errors = (findings: Finding[]) => findings.flatMap(({ level, message }) => (level === 'error' ? [message] : []));

/**
 * HappyView's admin API in memory, as a deployed project leaves it: the show script and the module it imports. `hpy`
 * only logs its command.
 */
class FakeAdmin {
	readonly stored = new Map<string, StoredScript>([[SHOW_SCRIPT.id, SHOW_SCRIPT]]);
	/** The bodies of each POST /admin/scripts, in order. */
	readonly saved: unknown[] = [];
	/** The uploads, `hpy` commands and reads of the scripts, in order. */
	readonly log: string[] = [];
	upload = (): Response => Response.json({}, { status: 201 });
	publishing: { nsid: string; status: string; auto_publish: boolean }[] = [];
	publishingAnswer = () =>
		Response.json({ usable: true, targets: [], rules: [], lexicons: this.publishing, orphans: [] });
	stats = () => Response.json(STATS);

	runDeploy(scripts: { id: string; body: string }[]): Promise<Finding[]> {
		const hpy = async (args: string[]) => {
			this.log.push(`hpy ${args.join(' ')}`);
		};

		return deploy(this.client(), hpy, PROJECT, scripts);
	}

	client(): HappyViewClient {
		return new HappyViewClient({
			url: 'https://hv.test',
			apiKey: 'hv_deploy',
			fetch: (input, init) => this.fetch(input, init)
		});
	}

	private async fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
		const request = new Request(input, init);
		const route = `${request.method} ${new URL(request.url).pathname}`;

		if (route === 'POST /admin/scripts') {
			const script: { id: string; body: string } = await request.json();
			this.log.push(`upload ${script.id}`);
			const answer = this.upload();

			if (!answer.ok) return answer;
			this.saved.push(script);
			this.stored.set(script.id, dashboard(script));

			return answer;
		}

		if (route === 'GET /admin/scripts') {
			this.log.push('read scripts');

			return Response.json([...this.stored.values()]);
		}

		if (route === 'GET /admin/scripts/modules')
			return Response.json([{ id: 'src/lib/env.ts', path: 'src/lib/env.ts', language: 'typescript', source: '' }]);

		if (route === 'GET /admin/lexicon-publishing') return this.publishingAnswer();

		if (route === 'GET /xrpc/computer.localnetwork.directory.getStats') return this.stats();

		return Response.json({ error: 'NotFound' }, { status: 404 });
	}
}
