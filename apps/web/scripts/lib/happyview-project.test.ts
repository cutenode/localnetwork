import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'smol-toml';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GENRE_ALIASES, GENRE_FAMILIES } from '#lib/taxonomy/genres.ts';
import { FEE_TIER_ORDER } from '#lib/taxonomy/options.ts';
import { LEXICON_DOCS } from '../../src/lib/server/atproto/lexicons.ts';
import { PROJECT, projectHandlers, readCollections, recordLexicons, writeProject } from './happyview-project.ts';

const ROOT = 'did:plc:d42l64gsczg6qh2vo243xv5l';

/** happyview.toml's per-lexicon settings, the part this checks. */
const lexiconSettings = z.object({
	lexicons: z.record(z.string(), z.object({ indexed: z.boolean().optional() })).default({})
});

const folders: string[] = [];

afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe('writeProject', () => {
	it('copies every record and definition lexicon of ours but the space declarations, at the path of its NSID', () => {
		const project = emptyProject();

		writeProject(project, ROOT);

		const copied = LEXICON_DOCS.filter((doc) => ['record', undefined].includes(doc.defs.main?.type)).map(
			(doc) => doc.id
		);

		expect(copied.filter((nsid) => !existsSync(lexiconPath(project, nsid)))).toEqual([]);
		expect(existsSync(lexiconPath(project, 'computer.localnetwork.space.staff'))).toBe(false);
	});

	it('copies a query or procedure only with a script beside it, since the web app serves the rest', () => {
		const project = projectWith({ 'lexicons/computer/localnetwork/directory/getStats.ts': '' });

		writeProject(project, ROOT);

		const copied = ['directory.getStats', 'directory.getCharts', 'directory.requestIndex'].map((name) =>
			existsSync(lexiconPath(project, `computer.localnetwork.${name}`))
		);

		expect(copied).toEqual([true, false, false]);
	});

	it("leaves no query or procedure in the project without its handler, so HappyView answers every one it's given", () => {
		const project = emptyProject();

		for (const folder of ['src/lexicons', 'dashboard']) copyScripts(project, folder);

		writeProject(project, ROOT);
		const { queries } = projectHandlers(project);

		const served = LEXICON_DOCS.filter((doc) => ['query', 'procedure'].includes(doc.defs.main?.type ?? ''));
		const unhandled = served.filter((doc) => existsSync(lexiconPath(project, doc.id)) && !queries.includes(doc.id));
		expect(unhandled.map((doc) => doc.id)).toEqual([]);
	});

	it('names the root, never the placeholder, as every space authority the permission set grants', () => {
		const project = emptyProject();

		writeProject(project, ROOT);

		const authorities = new Set(LEXICON_DOCS.flatMap((doc) => authoritiesIn(lexiconPath(project, doc.id))));
		expect([...authorities]).toEqual([ROOT]);
	});

	it('removes a copy whose lexicon is gone and keeps the script beside it', () => {
		const project = emptyProject();
		const stale = lexiconPath(project, 'computer.localnetwork.directory.getGone');
		const script = stale.replace(/\.json$/, '.ts');
		mkdirSync(dirname(stale), { recursive: true });
		writeFileSync(stale, '{}');
		writeFileSync(script, 'export default function handle() {}\n');

		writeProject(project, ROOT);

		expect([existsSync(stale), existsSync(script)]).toEqual([false, true]);
	});

	it("writes the app's genre and fee taxonomies into the project's taxonomy module", async () => {
		const project = emptyProject();

		writeProject(project, ROOT);

		const taxonomy = await import(pathToFileURL(join(project, 'src/lib/taxonomy.ts')).href);
		expect(taxonomy).toMatchObject({
			GENRE_FAMILIES: GENRE_FAMILIES.map(({ id, genres, near = [] }) => ({ id, genres, near })),
			GENRE_ALIASES: Object.fromEntries(GENRE_ALIASES),
			FEE_TIERS: FEE_TIER_ORDER
		});
	});
});

describe('readCollections', () => {
	it('reads the collection a record script sits beside', () => {
		const project = projectWith({ 'lexicons/computer/localnetwork/show.index.ts': 'export default () => true;\n' });

		expect([...readCollections(project)]).toEqual(['computer.localnetwork.show']);
	});

	it('reads a collection a module names, but not one only a test names', () => {
		const project = projectWith({
			'lib/directory.ts': "export const LISTING = 'computer.localnetwork.listing';\n",
			'lib/directory.test.ts': "const SHOW = 'computer.localnetwork.show';\n"
		});

		expect([...readCollections(project)]).toEqual(['computer.localnetwork.listing']);
	});
});

describe('projectHandlers', () => {
	it("names the project's record scripts and the dashboard's by collection, and its queries, leaving tests out", () => {
		const project = projectWith({
			'lexicons/computer/localnetwork/show.index.ts': 'export default () => true;\n',
			'lexicons/computer/localnetwork/show.test.ts': '',
			'lexicons/computer/localnetwork/directory/getStats.ts': 'export default () => ({});\n',
			'lib/directory.ts': '',
			'../dashboard/app.bsky.graph.follow.ts': 'export default () => true;\n'
		});

		expect(projectHandlers(project)).toEqual({
			collections: ['app.bsky.graph.follow', 'computer.localnetwork.show'],
			queries: ['computer.localnetwork.directory.getStats']
		});
	});
});

describe('happyview.toml', () => {
	it('turns indexing off for exactly the record lexicons no script reads', () => {
		const project = emptyProject();
		copyScripts(project, 'src');
		writeProject(project, ROOT);
		const read = readCollections(project);

		const { lexicons } = lexiconSettings.parse(parse(readFileSync(join(PROJECT, 'happyview.toml'), 'utf8')));

		const unindexed = Object.entries(lexicons).flatMap(([nsid, { indexed }]) => (indexed === false ? [nsid] : []));
		expect(unindexed.toSorted()).toEqual(
			recordLexicons(project)
				.filter((nsid) => !read.has(nsid))
				.toSorted()
		);
	});
});

// Helpers

function emptyProject(): string {
	const folder = mkdtempSync(join(tmpdir(), 'happyview-project-'));
	folders.push(folder);

	return folder;
}

/** A project holding our lexicons and `files` under src/, keyed by their path there. */
function projectWith(files: Record<string, string>): string {
	const project = emptyProject();
	writeProject(project, ROOT);

	for (const [path, source] of Object.entries(files)) {
		mkdirSync(dirname(join(project, 'src', path)), { recursive: true });
		writeFileSync(join(project, 'src', path), source);
	}

	return project;
}

/**
 * Copies the HappyView project's `folder` into `project`, scripts only. Tests and lexicon copies stay behind: nothing
 * here reads a test, and writeProject replaces every copy. Each file copied costs time on a busy disk, and copying all
 * of them pushed a test past 5 s.
 */
function copyScripts(project: string, folder: string): void {
	cpSync(join(PROJECT, folder), join(project, folder), {
		recursive: true,
		filter: (source) => !source.endsWith('.json') && !source.endsWith('.test.ts')
	});
}

function lexiconPath(project: string, nsid: string): string {
	return join(project, 'src/lexicons', `${nsid.replaceAll('.', '/')}.json`);
}

/** Every `authority` a lexicon file holds, wherever in it; none for a file that isn't there. */
function authoritiesIn(path: string): string[] {
	if (!existsSync(path)) return [];

	const authorities: string[] = [];

	JSON.parse(readFileSync(path, 'utf8'), (key, value) => {
		if (key === 'authority') authorities.push(value);

		return value;
	});

	return authorities;
}
