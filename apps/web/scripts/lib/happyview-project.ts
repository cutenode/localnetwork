import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GENRE_ALIASES, GENRE_FAMILIES } from '#lib/taxonomy/genres.ts';
import { FEE_TIER_ORDER } from '#lib/taxonomy/options.ts';
import { PERMISSIONS } from '#lib/nsid.ts';
import { permissionSetFor } from '../../src/lib/server/atproto/lexicons.ts';
import { LEXICON_ROOTS } from './lexicon-files.ts';

/** The HappyView project `hpy happyview` checks, tests and deploys. */
export const PROJECT = join(import.meta.dirname, '../../happyview');

/**
 * Production's root, the account ROOT_IDENTIFIER names in .railway/railway.ts (`_atproto.localnetwork.computer`). The
 * project is only ever deployed there, and HappyView publishes its lexicons as they are, so the permission set's spaces
 * have to name this DID already.
 */
export const PRODUCTION_ROOT = 'did:plc:d42l64gsczg6qh2vo243xv5l';

const OURS = LEXICON_ROOTS[0];

/** Every file under `folder` that ends in `extension`, relative to it, with `/` between folders on every OS. */
function filesIn(folder: string, extension: string): string[] {
	return readdirSync(folder, { recursive: true, encoding: 'utf8' })
		.filter((file) => file.endsWith(extension))
		.map((file) => file.split('\\').join('/'));
}

/**
 * Copies our lexicons (lexicons/computer/) into `project`'s src/lexicons/, where HappyView reads them beside their
 * scripts, with the permission set naming `rootDid` as its spaces' authority (`permissionSetFor`). Copies left from a
 * lexicon that's since gone are removed, and the scripts beside them kept.
 * A query or procedure with no script beside it stays out too: the web app serves it, and HappyView would answer it
 * with an error (`hpy happyview check` warns about each).
 * Space declarations stay out: HappyView reads them as its own older spaces draft, which wants a `name` ours don't have
 * (https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.42/src/lexicon/mod.rs#L101), so a project with
 * them doesn't build. Our spaces live on PDSes, and no script reads one.
 */
function copyLexicons(project: string, rootDid: string): void {
	const target = join(project, 'src/lexicons/computer');

	mkdirSync(target, { recursive: true });

	for (const file of filesIn(target, '.json')) rmSync(join(target, file));

	for (const file of filesIn(OURS, '.json')) {
		const source = readFileSync(join(OURS, file), 'utf8');
		const doc: { id: string; defs: { main?: { type: string } } } = JSON.parse(source);

		const type = doc.defs.main?.type;
		const served = type === 'query' || type === 'procedure';

		if (type === 'space' || (served && !existsSync(join(target, file.replace(/\.json$/, '.ts'))))) continue;

		const pinned =
			doc.id === PERMISSIONS
				? `${JSON.stringify({ ...doc, defs: { ...doc.defs, main: permissionSetFor(rootDid) } }, null, '\t')}\n`
				: source;

		mkdirSync(dirname(join(target, file)), { recursive: true });
		writeFileSync(join(target, file), pinned);
	}
}

/**
 * Writes the genre and fee taxonomies the queries score with into `project`'s src/lib/taxonomy.ts, from the app's
 * (src/lib/taxonomy/), so the two can't drift and a change ships in the same deploy as the code that reads it.
 */
function writeTaxonomy(project: string): void {
	const families = GENRE_FAMILIES.map(({ id, genres, near = [] }) => ({ id, genres, near }));

	writeFileSync(
		join(project, 'src/lib/taxonomy.ts'),
		[
			'// Written by scripts/happyview-project.ts from src/lib/taxonomy/; edit those instead.',
			'',
			'export type GenreFamily = { id: string; genres: string[]; near: string[] };',
			'',
			`export const GENRE_FAMILIES: readonly GenreFamily[] = ${JSON.stringify(families)};`,
			'',
			`export const GENRE_ALIASES: Readonly<Record<string, string>> = ${JSON.stringify(Object.fromEntries(GENRE_ALIASES))};`,
			'',
			`export const FEE_TIERS: readonly string[] = ${JSON.stringify(FEE_TIER_ORDER)};`,
			''
		].join('\n')
	);
}

/** Writes what `project` generates from the app before hpy reads it: our lexicons, and the taxonomy module. */
export function writeProject(project: string, rootDid: string): void {
	copyLexicons(project, rootDid);
	mkdirSync(join(project, 'src/lib'), { recursive: true });
	writeTaxonomy(project);
}

/** The lexicons in `project`'s src/lexicons/. */
function projectLexiconDocs(project: string): { id: string; defs: { main?: { type: string } } }[] {
	const lexicons = join(project, 'src/lexicons');

	return filesIn(lexicons, '.json').map((file) => JSON.parse(readFileSync(join(lexicons, file), 'utf8')));
}

/** The NSIDs of every lexicon in `project`'s src/lexicons/. */
export function projectLexicons(project: string): string[] {
	return projectLexiconDocs(project).map(({ id }) => id);
}

/** The NSIDs of the record lexicons in `project`'s src/lexicons/. */
export function recordLexicons(project: string): string[] {
	return projectLexiconDocs(project).flatMap((doc) => (doc.defs.main?.type === 'record' ? [doc.id] : []));
}

/** A record script's file name: the record lexicon's name, the event it handles, and the language's extension. */
const RECORD_SCRIPT = /^(.+)\.(index|create|update|delete)\.ts$/;

/**
 * What `project` and its dashboard's record scripts handle, by NSID: the collections a record script runs for (a
 * `<name>.index.ts` beside its lexicon, or `dashboard/<nsid>.ts`) and the queries a `<name>.ts` beside its lexicon serves.
 */
export function projectHandlers(project: string) {
	const handlers = filesIn(join(project, 'src/lexicons'), '.ts').filter((file) => !file.endsWith('.test.ts'));
	const nsid = (file: string) => file.replaceAll('/', '.');
	const dashboard = filesIn(join(project, 'dashboard'), '.ts').map((file) => file.slice(0, -'.ts'.length));

	return {
		collections: [
			...handlers.flatMap((file) => {
				const recordScript = RECORD_SCRIPT.exec(file);

				return recordScript ? [nsid(recordScript[1])] : [];
			}),
			...dashboard
		].toSorted(),
		queries: handlers
			.filter((file) => !RECORD_SCRIPT.test(file))
			.map((file) => nsid(file.slice(0, -'.ts'.length)))
			.toSorted()
	};
}

/**
 * The record lexicons `project`'s scripts read: those with a record script beside them, and those a script or a module
 * names in quotes (a query's SQL or `happyview.db` reads), tests left out. HappyView only stores a collection's records
 * while it indexes it, so these are the ones to keep indexed.
 */
export function readCollections(project: string): Set<string> {
	const src = join(project, 'src');
	const records = recordLexicons(project);
	const scripts = filesIn(src, '.ts').filter((file) => !file.endsWith('.test.ts'));
	const read = new Set<string>();

	for (const file of scripts) {
		const recordScript = RECORD_SCRIPT.exec(file);

		if (file.startsWith('lexicons/') && recordScript)
			read.add(recordScript[1].slice('lexicons/'.length).replaceAll('/', '.'));

		const source = readFileSync(join(src, file), 'utf8');

		for (const nsid of records)
			if (new RegExp(`['"\`]${nsid.replaceAll('.', '\\.')}['"\`]`).test(source)) read.add(nsid);
	}

	return read;
}
