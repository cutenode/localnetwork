import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { ProjectModule, ServedScript } from './client';

/** A relative import's specifier: `import x from './x'`, `export { y } from '../y'`, `import './z'` or `import('./w')`. */
const RELATIVE_IMPORT = /\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;

/**
 * The paths of the modules `path`'s `source` imports, and of the ones those import, from `modules` (path to source).
 * Imports are extensionless, so `./x` is `x`, `x.ts` or `x/index.ts`, whichever the project has.
 */
function imported(path: string, source: string, modules: Map<string, string>, found = new Set<string>()): Set<string> {
	for (const [, specifier] of source.matchAll(RELATIVE_IMPORT)) {
		const base = posix.join(posix.dirname(path), specifier);
		const target = [base, `${base}.ts`, `${base}/index.ts`].find((candidate) => modules.has(candidate));

		if (!target || found.has(target)) continue;
		found.add(target);
		imported(target, modules.get(target)!, modules, found);
	}

	return found;
}

const sha256 = (parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex');

/**
 * The version of a script as HappyView runs it: its body and the source of every module it imports. A dashboard script
 * has no file and imports nothing, so its body is all of it.
 */
function scriptVersion(script: ServedScript, modules: Map<string, string>): string {
	const imports = script.path ? [...imported(script.path, script.body, modules)].toSorted() : [];

	return sha256([script.body, ...imports.flatMap((path) => [path, modules.get(path)!])]);
}

const byPath = (modules: ProjectModule[]) => new Map(modules.map(({ path, source }) => [path, source]));

/** The version of each collection's record script (`record.index:<nsid>`) HappyView serves, by collection. */
export function recordScriptVersions(scripts: ServedScript[], modules: ProjectModule[]): Map<string, string> {
	const sources = byPath(modules);

	return new Map(
		scripts.flatMap((script) =>
			script.id.startsWith('record.index:')
				? [[script.id.slice('record.index:'.length), scriptVersion(script, sources)] as const]
				: []
		)
	);
}

/** What HappyView serves, as the System page and the deploy report it. */
export type DeployedScripts = {
	/** Handlers the deployed project's files define. */
	project: number;
	/** Scripts added in the dashboard, which the deploy uploads (the other apps' record scripts). */
	dashboard: number;
	/** Scripts still in Lua, by id. */
	lua: string[];
	/** Scripts no installed interpreter runs, by id: HappyView dead-letters their records and stores them unfiltered. */
	inert: string[];
	/** Project handlers over a dashboard copy, by id, which answers again if the file goes. */
	shadowing: string[];
	/** A hash of every script and module, the same as the deploy prints, to tell which deploy is live. */
	version: string;
};

/** Sums up what HappyView serves (`scripts` and `modules`, its GET /admin/scripts and /admin/scripts/modules). */
export function deployedScripts(scripts: ServedScript[], modules: ProjectModule[]): DeployedScripts {
	const ids = (match: (script: ServedScript) => boolean) =>
		scripts.flatMap((script) => (match(script) ? [script.id] : []));

	const sorted = scripts.toSorted((a, b) => a.id.localeCompare(b.id));

	return {
		project: scripts.filter(({ path }) => path !== null).length,
		dashboard: scripts.filter(({ path }) => path === null).length,
		lua: ids(({ language }) => language === 'lua'),
		inert: ids(({ runnable }) => !runnable),
		shadowing: ids(({ shadowsStored }) => shadowsStored),
		version: sha256([
			...sorted.flatMap(({ id, body }) => [id, body]),
			...modules.toSorted((a, b) => a.path.localeCompare(b.path)).flatMap(({ path, source }) => [path, source])
		])
	};
}
