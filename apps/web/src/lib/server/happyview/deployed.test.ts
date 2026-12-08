import { describe, expect, it } from 'vitest';
import type { ProjectModule, ServedScript } from './client';
import { deployedScripts, recordScriptVersions } from './deployed';

const SHOW = 'computer.localnetwork.show';

/** The show record script as a deployed project serves it, importing `lib/shows` and `lib/env`. */
const showScript = (body = "import { keep } from '../../../lib/shows';\nimport { rootDid } from '../../../lib/env';") =>
	served({ id: `record.index:${SHOW}`, path: 'src/lexicons/computer/localnetwork/show.index.ts', body });

const MODULES: ProjectModule[] = [
	{ path: 'src/lib/shows.ts', source: "import { near } from './geo';\nexport const keep = 1;" },
	{ path: 'src/lib/geo/index.ts', source: 'export const near = 1;' },
	{ path: 'src/lib/env.ts', source: 'export const rootDid = 1;' },
	{ path: 'src/lib/taxonomy.ts', source: 'export const FEE_TIERS = [];' }
];

/** `modules` with the one at `path` holding `source` instead. */
const editing = (modules: ProjectModule[], path: string, source: string) =>
	modules.map((module) => (module.path === path ? { path, source } : module));

const versionOf = (scripts: ServedScript[], modules: ProjectModule[]) =>
	recordScriptVersions(scripts, modules).get(SHOW);

describe('recordScriptVersions', () => {
	it('changes when the handler or any module it imports changes, directly or through another module', () => {
		const before = versionOf([showScript()], MODULES);

		expect(versionOf([showScript(`${showScript().body}\n// reworded`)], MODULES)).not.toBe(before);
		expect(versionOf([showScript()], editing(MODULES, 'src/lib/env.ts', 'export const rootDid = 2;'))).not.toBe(before);
		// lib/shows imports ./geo, which is geo/index.ts.
		expect(versionOf([showScript()], editing(MODULES, 'src/lib/geo/index.ts', 'export const near = 2;'))).not.toBe(
			before
		);
	});

	it("stays the same when a module the handler doesn't import changes", () => {
		const before = versionOf([showScript()], MODULES);

		expect(versionOf([showScript()], editing(MODULES, 'src/lib/taxonomy.ts', 'export const FEE_TIERS = [1];'))).toBe(
			before
		);
	});

	it('keys each record script by its collection, and leaves queries out', () => {
		const followScript = served({ id: 'record.index:app.bsky.graph.follow', body: 'export default () => undefined;' });

		const query = served({
			id: 'xrpc.query:computer.localnetwork.directory.getStats',
			path: 'src/lexicons/computer/localnetwork/directory/getStats.ts'
		});

		expect([...recordScriptVersions([showScript(), followScript, query], MODULES).keys()]).toEqual([
			SHOW,
			'app.bsky.graph.follow'
		]);
	});

	it("versions a dashboard script by its body alone, since it can't import", () => {
		const followScript = (body: string) => served({ id: 'record.index:app.bsky.graph.follow', body });

		const version = (body: string, modules: ProjectModule[]) =>
			recordScriptVersions([followScript(body)], modules).get('app.bsky.graph.follow');

		expect(version("import { keep } from './lib/shows';", MODULES)).toBe(
			version("import { keep } from './lib/shows';", editing(MODULES, 'src/lib/shows.ts', 'export const keep = 2;'))
		);
		expect(version('a', MODULES)).not.toBe(version('b', MODULES));
	});
});

describe('deployedScripts', () => {
	it("counts the project's and the dashboard's scripts, and names the ones left in Lua, inert or shadowing", () => {
		const scripts = [
			showScript(),
			served({ id: 'xrpc.query:computer.localnetwork.directory.getStats', path: 'src/x.ts', shadowsStored: true }),
			served({ id: 'record.index:app.userinput.space', language: 'lua', runnable: false })
		];

		expect(deployedScripts(scripts, MODULES)).toEqual({
			project: 2,
			dashboard: 1,
			lua: ['record.index:app.userinput.space'],
			inert: ['record.index:app.userinput.space'],
			shadowing: ['xrpc.query:computer.localnetwork.directory.getStats'],
			version: expect.stringMatching(/^[0-9a-f]{64}$/)
		});
	});

	it('gives the same version whatever order HappyView lists them in, and another for any change', () => {
		const followScript = served({ id: 'record.index:app.bsky.graph.follow', body: 'export default () => undefined;' });
		const { version } = deployedScripts([showScript(), followScript], MODULES);

		expect(deployedScripts([followScript, showScript()], MODULES.toReversed()).version).toBe(version);
		expect(deployedScripts([showScript(), followScript], editing(MODULES, 'src/lib/taxonomy.ts', '')).version).not.toBe(
			version
		);
		expect(deployedScripts([showScript()], MODULES).version).not.toBe(version);
	});
});

// Helpers

/** A healthy TypeScript script HappyView serves, from the dashboard unless `path` names its project file. */
function served(script: Partial<ServedScript> & Pick<ServedScript, 'id'>): ServedScript {
	return { body: '', path: null, language: 'typescript', shadowsStored: false, runnable: true, ...script };
}
