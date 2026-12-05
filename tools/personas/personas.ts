// PERSONAS.md's generated blocks, built from the table under each persona's heading, and what a review
// agent gets to read. The tables are the truth: each says what the persona builds on, which tools it
// uses, its status, the PR labels (areas) and flags it cares about, and the matrix and the areas at
// the top are written from them between marker comments. The areas table also lists every label in
// .github/labeler/, with what its file's `# Area:` comment says it covers and the paths it matches. A heading with no table (a group of
// personas) isn't a persona. Each persona also says what it asks of a change, as Blocks: or Note: bullets.
//
//   node tools/personas/cli.ts write             # writes both blocks
//   node tools/personas/cli.ts check             # fails while either is out of date, or a table is wrong
//   node tools/personas/cli.ts pick <label...>   # the personas a pull request with these labels is for
//   node tools/personas/cli.ts show <persona>    # a persona, what it builds on, and how to review as it
//
// personas.test.ts checks the repository's own PERSONAS.md, so CI fails on a stale block.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { anchor } from '../readmes/readmes.ts';

/** The tools a persona can use, in the order the tables and the matrix list them. */
export const USES = ['Web', 'locallibrary', 'localtoolbox', 'Plugins'];

/** A status's first word: what's there for the persona. */
export const STATUSES = ['built', 'planned', 'indirect'];

/** What may follow a status, in this order, each at most once. */
export const QUALIFIERS = ['behind flags', 'partly planned'];

/** What a persona's Uses says when every tool it uses comes from the personas it builds on. */
export const INHERITED_ONLY = '(inherited only)';

/** What a persona's Uses says when it neither lists nor inherits a tool, like a base that uses none. */
export const NO_TOOLS = '(no tools)';

/** What Builds on, Areas or Flags says when there's nothing to list. */
export const NONE = '(none)';

/** What a persona that builds on no other says instead. */
export const ROOTS = ['(base)', NONE];

/**
 * Where the names an Areas or Flags cell can hold come from: one file each in `folder`, named for it.
 * Areas are the labels actions/labeler puts on a pull request (tools/labeler/labeler.ts), and each
 * file starts with what its area covers: a line `# Area: ` and the comment lines right under it.
 */
export const AREAS = { column: 'Areas', folder: '.github/labeler', extension: '.yml' };

export const FLAGS = { column: 'Flags', folder: 'flags/catalog', extension: '.json' };

/** The line that starts what a persona asks of a change, and how each of its bullets starts. */
export const ASK = '**Ask of a change**';

export const ASK_KINDS = ['Blocks', 'Note'];

/** The section `show` ends with, which says how to review as a persona. */
export const REVIEWING = '## Reviewing a change as a persona';

export const START = '<!-- personas matrix: written by `node tools/personas/cli.ts write` from the tables below -->';

export const END = '<!-- end of personas matrix -->';

export const AREAS_START =
	'<!-- areas: written by `node tools/personas/cli.ts write` from .github/labeler/ and the tables below -->';

export const AREAS_END = '<!-- end of areas -->';

export const USAGE = 'usage: cli.ts check|write|pick <label...>|show <persona>';

const FIX = 'run `node tools/personas/cli.ts write`';

const HEADER = '| Builds on | Uses | Status | Areas | Flags |';

const COLUMNS = ['Persona', 'Builds on', ...USES, 'Status'];

/**
 * A persona: its heading, the heading's anchor, its table read, the tools it gets from the personas it
 * builds on at any depth, and its whole section. `uses` holds only the tools it lists itself.
 */
export type Persona = {
	name: string;
	anchor: string;
	buildsOn: string;
	parents: string[];
	uses: string[];
	/** The Uses cell when it lists no tool: INHERITED_ONLY or NO_TOOLS, else empty. */
	empty: string;
	inherited: string[];
	status: string;
	areas: string[];
	flags: string[];
	/** From its heading to the next heading of its level or higher. */
	section: string;
};

/**
 * A glob that puts an area's label on a pull request, whether it's a catch-all's `unclaimed-files-in`,
 * and whether the folder it starts in is in the repository, so the areas table can link it.
 */
export type Glob = { glob: string; unclaimed: boolean; found: boolean };

/** An area: its label as GitHub shows it, what its `# Area:` comment says it covers, and its globs. */
export type Area = { label: string; description: string; globs: Glob[] };

/** What Areas and Flags can name: each area by its file's name, and the flag keys. */
export type Names = { areas: Map<string, Area>; flags: Set<string> };

// What a Builds on cell links to, and why any part of it can't be read.
type Parents = { parents: string[]; problems: string[] };

/** The personas a file's tables describe, and what's wrong with the tables. */
type Read = { personas: Persona[]; problems: string[] };

/** A file with its blocks written and the ones that changed, or as it was with what stopped that. */
type Rebuilt = { markdown: string; problems: string[]; stale: string[] };

/** The lines a command prints, and whether it passed. */
type Result = { lines: string[]; ok: boolean };

// The table right under a heading: the heading's level and text, the table's header, and its row.
// Any header that starts like a persona's counts, so an old or broken one is told how to look.
const TABLE = /^(#{3,4}) (.+)\n\n(\| Builds on \|.*)\n\|[-| ]+\|\n(.*)$/gm;

// The line an area's file names its label on, and its matches and globs, as tools/labeler/labeler.ts reads them.
const LABEL = /^"([^"]+)":$/m;

const GLOB = /^ {6}- ([a-z-]+):$|^ {10}- "([^"]*)"$/gm;

// What an area covers: `# Area: ` and the comment lines right under it, up to a bare `#` or the label.
const DESCRIPTION = /^# Area: (.+(?:\n# \S.*)*)/m;

// A Cargo.toml's workspace members, or the area labels a crate or plugin names in it.
const MEMBERS = /^members = (\[.*\])$/m;

const CRATE_LABELS = /^labels = (\[.*\])$/m;

const cells = (row: string) =>
	row
		.replace(/^\||\|$/g, '')
		.split('|')
		.map((cell) => cell.trim());

const list = (cell: string) => (cell === '' ? [] : cell.split(/,\s*/));

const link = (persona: Persona) => `[${persona.name}](#${persona.anchor})`;

// `markdown` from the heading at `at`, of `level` hashes, to the next heading of that level or higher.
const sectionAt = (markdown: string, at: number, level: number) => {
	const rest = markdown.slice(at);
	const body = rest.indexOf('\n');
	const end = rest.slice(body).search(new RegExp(`^#{1,${level}} `, 'm'));

	return (end === -1 ? rest : rest.slice(0, body + end)).trimEnd();
};

// Whether `parts` are all in `allowed`, in its order, each once.
const inOrder = (parts: string[], allowed: string[]) =>
	parts.every(
		(part, index) =>
			allowed.includes(part) && (index === 0 || allowed.indexOf(parts[index - 1]) < allowed.indexOf(part))
	);

function usesProblems(name: string, uses: string[]): string[] {
	if (uses.length === 0) return [`${name}: uses no tool: list its own, or write ${INHERITED_ONLY} or ${NO_TOOLS}`];

	const unknown = uses.filter((use) => !USES.includes(use));

	if (unknown.length > 0) return unknown.map((use) => `${name}: "${use}" isn't a tool (${USES.join(', ')})`);

	return inOrder(uses, USES) ? [] : [`${name}: list its tools once each, in the order ${USES.join(', ')}`];
}

function statusProblems(name: string, [first, ...rest]: string[]): string[] {
	if (!STATUSES.includes(first)) return [`${name}: its status starts with one of ${STATUSES.join(', ')}`];

	return inOrder(rest, QUALIFIERS)
		? []
		: [`${name}: after "${first}", its status takes ${QUALIFIERS.join(', ')}, in that order`];
}

// What's wrong with an Areas or Flags cell, which is (none) or names from `known`, each once.
function namesProblems(
	name: string,
	{ column, folder, extension }: typeof AREAS,
	cell: string,
	known: { has: (part: string) => boolean }
): string[] {
	if (cell === '') return [`${name}: ${column} is empty: list them, or write ${NONE}`];

	if (cell === NONE) return [];

	const parts = list(cell);

	return parts.flatMap((part, index) => [
		...(known.has(part)
			? []
			: [
					`${name}: ${column} names "${part}", but there's no ${folder}/${part}${extension}: name a file in ${folder}/`
				]),
		...(parts.indexOf(part) < index ? [`${name}: ${column} lists "${part}" twice: list it once`] : [])
	]);
}

// What's wrong with the Ask of a change in a persona's section, which runs to the next bold line or heading.
function askProblems(name: string, section: string): string[] {
	const kinds = ASK_KINDS.map((kind) => `${kind}:`).join(' or ');
	const lines = section.split('\n');
	const at = lines.indexOf(ASK);

	if (at === -1) return [`${name}: has no ${ASK}: add it, with bullets that start ${kinds}`];

	const end = lines.findIndex((line, index) => index > at && /^(\*\*.+\*\*|#+ .*)$/.test(line));
	const bullets = lines.slice(at + 1, end === -1 ? undefined : end).filter((line) => line.startsWith('- '));

	if (bullets.length === 0) return [`${name}: its ${ASK} has no bullet: add one that starts ${kinds}`];

	return bullets
		.filter((bullet) => !ASK_KINDS.some((kind) => bullet.startsWith(`- ${kind}: `)))
		.map((bullet) => `${name}: the ${ASK} bullet "${bullet.slice(2, 42)}" needs to start ${kinds}`);
}

// What a Builds on cell links to, or why it can't be read.
function parentsOf(name: string, cell: string): Parents {
	if (ROOTS.includes(cell)) return { parents: [], problems: [] };

	const parents: string[] = [];
	const problems: string[] = [];

	for (const part of list(cell)) {
		const found = /^\[[^\]]+\]\(#([^)]+)\)$/.exec(part);

		if (found) parents.push(found[1]);
		else problems.push(`${name}: "${part}" isn't ${ROOTS.join(' or ')} or a link to a persona`);
	}

	if (parents.length + problems.length === 0) problems.push(`${name}: builds on nothing: say ${ROOTS.join(' or ')}`);

	return { parents, problems };
}

// Each chain of Builds on links that comes back to where it started. The same cycle is found from
// every persona on it, so each is told from its first anchor, and personasIn keeps one of each.
function cycles(personas: Persona[]): string[] {
	const byAnchor = new Map(personas.map((persona) => [persona.anchor, persona]));
	const found: string[] = [];

	const walk = (path: Persona[]) => {
		// A link to no persona leads nowhere; personasIn reports it.
		const parents = path[path.length - 1].parents.flatMap((key) => byAnchor.get(key) ?? []);

		for (const parent of parents) {
			if (parent === path[0]) {
				const first = path.reduce((least, persona) => (persona.anchor < least.anchor ? persona : least));
				const at = path.indexOf(first);
				const names = [...path.slice(at), ...path.slice(0, at), first].map((persona) => persona.name);
				found.push(`builds on itself: ${names.join(', then ')}`);
			} else if (!path.includes(parent)) {
				walk([...path, parent]);
			}
		}
	};

	for (const persona of personas) walk([persona]);

	return found;
}

// The personas `persona` builds on at any depth, nearest first, each once. A link to no persona, and
// a circle back to `persona`, lead nowhere; personasIn reports both.
function ancestors(persona: Persona, personas: Persona[]): Persona[] {
	const byAnchor = new Map(personas.map((each) => [each.anchor, each]));
	const found: Persona[] = [];
	const queue = [...persona.parents];

	for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
		const parent = byAnchor.get(key);

		if (parent === undefined || parent === persona || found.includes(parent)) continue;

		found.push(parent);
		queue.push(...parent.parents);
	}

	return found;
}

// Fills in each persona's inherited tools, and says where a persona lists a tool it already inherits,
// or says (inherited only) or (no tools) when the other is true. Areas aren't inherited: `show` already
// brings in the personas a persona builds on, so a reviewer for a base reads every persona on it.
function inherit(personas: Persona[]): string[] {
	const problems: string[] = [];

	for (const persona of personas) {
		const from = ancestors(persona, personas);
		persona.inherited = USES.filter((use) => from.some((base) => base.uses.includes(use)));

		for (const use of persona.uses) {
			const base = from.find((ancestor) => ancestor.uses.includes(use));

			if (base) problems.push(`${persona.name}: ${use} is inherited from ${base.name}: remove it from Uses`);
		}

		if (persona.empty === INHERITED_ONLY && persona.inherited.length === 0) {
			problems.push(`${persona.name}: inherits no tool, so write ${NO_TOOLS} instead of ${INHERITED_ONLY}`);
		}

		if (persona.empty === NO_TOOLS && persona.inherited.length > 0) {
			problems.push(
				`${persona.name}: inherits ${persona.inherited.join(', ')}, so write ${INHERITED_ONLY} instead of ${NO_TOOLS}`
			);
		}
	}

	return problems;
}

// The JSON array `pattern` finds in `text`, or none.
const arrayIn = (pattern: RegExp, text: string): string[] => JSON.parse(pattern.exec(text)?.[1] ?? '[]');

// Each crate and plugin in the Cargo workspace at `root`, as its folder's `**`, with the area labels its
// Cargo.toml names. tools/labeler/labeler.ts reads the same labels through cargo metadata, which this
// reads the files for instead, so the tools' tests don't need cargo.
function crates(root: string): [string, string[]][] {
	const manifest = (folder: string) => {
		const file = join(root, folder, 'Cargo.toml');

		return existsSync(file) ? readFileSync(file, 'utf8') : '';
	};

	return arrayIn(MEMBERS, manifest('.'))
		.flatMap((member) =>
			member.endsWith('/*')
				? readdirSync(join(root, member.slice(0, -2))).map((folder) => `${member.slice(0, -1)}${folder}`)
				: [member]
		)
		.map((folder) => [`${folder}/**`, arrayIn(CRATE_LABELS, manifest(folder))]);
}

// The folder a glob starts in, before its first wildcard and less any `!`, as folderOf in
// tools/labeler/labeler.ts has it: `apps/web/src/` for `!apps/web/src/**/x.ts`, and '' at the root.
const folderOf = (glob: string) => {
	const path = glob.replace(/^!/, '');

	return path.slice(0, path.search(/[*?[{]|$/)).replace(/[^/]*$/, '');
};

// An area's file read: its label or else `name`, what it covers, and its globs in file order.
function areaIn(root: string, name: string, text: string): Area {
	let match = '';

	const globs = [...text.matchAll(GLOB)].flatMap(([, key, glob]) => {
		if (key) {
			match = key;

			return [];
		}

		return [{ glob, unclaimed: match === 'unclaimed-files-in', found: existsSync(join(root, folderOf(glob))) }];
	});

	return {
		label: LABEL.exec(text)?.[1] ?? name,
		description: DESCRIPTION.exec(text)?.[1].replaceAll('\n# ', ' ') ?? '',
		globs
	};
}

/** The areas and flag keys in the repository at `root`, from the files in AREAS' and FLAGS' folders. */
export function namesIn(root: string): Names {
	const files = ({ folder }: typeof AREAS) => readdirSync(join(root, folder));
	const owned = crates(root);

	const areas = files(AREAS).map((file): [string, Area] => {
		const area = areaIn(root, basename(file, extname(file)), readFileSync(join(root, AREAS.folder, file), 'utf8'));

		const fromCrates = owned.flatMap(([glob, labels]) =>
			labels.includes(area.label) ? [{ glob, unclaimed: false, found: true }] : []
		);

		return [basename(file, extname(file)), { ...area, globs: [...area.globs, ...fromCrates] }];
	});

	return { areas: new Map(areas), flags: new Set(files(FLAGS).map((file) => basename(file, extname(file)))) };
}

/** Every persona in `markdown` with a table, and what's wrong with the tables, checked against `names`. */
export function personasIn(markdown: string, names: Names): Read {
	const personas: Persona[] = [];
	const problems: string[] = [];
	let tables = 0;

	for (const match of markdown.matchAll(TABLE)) {
		const [, level, name, header, row] = match;
		const parts = cells(row);
		tables += 1;

		if (header !== HEADER || parts.length !== 5) {
			problems.push(`${name}: its table needs the header ${HEADER} and a row with a cell for each`);
			continue;
		}

		const [buildsOn, uses, status, areas, flags] = parts;
		const empty = uses === INHERITED_ONLY || uses === NO_TOOLS ? uses : '';
		const own = empty ? [] : list(uses);
		const section = sectionAt(markdown, match.index, level.length);
		const { parents, problems: links } = parentsOf(name, buildsOn);
		problems.push(
			...links,
			...(empty ? [] : usesProblems(name, own)),
			...statusProblems(name, list(status)),
			...namesProblems(name, AREAS, areas, names.areas),
			...namesProblems(name, FLAGS, flags, names.flags),
			...askProblems(name, section)
		);
		personas.push({
			name,
			anchor: anchor(name),
			buildsOn,
			parents,
			uses: own,
			empty,
			inherited: [],
			status,
			areas: areas === NONE ? [] : list(areas),
			flags: flags === NONE ? [] : list(flags),
			section
		});
	}

	const stray = markdown.split('\n').filter((line) => line.startsWith('| Builds on |')).length - tables;

	if (stray > 0) problems.push(`${stray} persona table(s) not right under a ### or #### heading`);

	const anchors = personas.map((persona) => persona.anchor);

	for (const persona of personas) {
		if (anchors.indexOf(persona.anchor) !== anchors.lastIndexOf(persona.anchor)) {
			problems.push(`${persona.name}: two personas have this heading`);
		}

		for (const parent of persona.parents) {
			if (!anchors.includes(parent)) problems.push(`${persona.name}: builds on #${parent}, which isn't a persona`);
		}
	}

	problems.push(...inherit(personas));

	return { personas, problems: [...new Set([...problems, ...cycles(personas)])] };
}

// `rows` under `columns` as a Markdown table, its columns padded to line up unless `pad` is false, for
// cells too long to pad every row to.
function table(columns: string[], rows: string[][], pad = true): string {
	const widths = columns.map((column, index) =>
		pad ? Math.max(column.length, ...rows.map((row) => row[index].length)) : 0
	);

	const line = (row: string[]) => `| ${row.map((cell, index) => cell.padEnd(widths[index])).join(' | ')} |`;

	return [line(columns), line(widths.map((width) => '-'.repeat(Math.max(width, 3)))), ...rows.map(line)].join('\n');
}

/** The matrix for `personas`, as Markdown with its columns padded to line up. */
export function matrix(personas: Persona[]): string {
	return table(
		COLUMNS,
		personas.map((persona) => [
			link(persona),
			persona.buildsOn,
			...USES.map((use) => (persona.uses.includes(use) ? 'yes' : persona.inherited.includes(use) ? 'inherited' : '')),
			persona.status
		])
	);
}

// An area's globs, grouped by the folder each starts in, the folder linked when it's in the repository
// and then what it matches there. A folder's `**` is the folder alone, and the root is no folder.
function paths(globs: Glob[]): string {
	const groups = new Map<string, { found: boolean; rests: string[] }>();

	for (const { glob, unclaimed, found } of globs) {
		const folder = folderOf(glob);
		const negated = glob.startsWith('!') ? '!' : '';
		const rest = `\`${negated}${glob.slice(negated.length + folder.length)}\`${unclaimed ? ' unclaimed' : ''}`;
		groups.set(folder, { found, rests: [...(groups.get(folder)?.rests ?? []), rest] });
	}

	return [...groups]
		.map(([folder, { found, rests }]) => {
			const what = rests.join(', ');
			const name = found ? `[\`${folder}\`](${folder})` : `\`${folder}\``;

			if (folder === '') return what;

			return what === '`**`' ? name : `${name}: ${what}`;
		})
		.join('<br>');
}

/** Every area by its file's name, sorted, with its label, what it covers, its paths and the personas that list it. */
export function areasTable(personas: Persona[], { areas }: Names): string {
	return table(
		['Area', 'Label', 'Covers', 'Paths', 'Personas'],
		[...areas]
			.toSorted(([a], [b]) => a.localeCompare(b))
			.map(([name, { label, description, globs }]) => [
				name,
				label,
				description,
				paths(globs),
				personas.flatMap((persona) => (persona.areas.includes(name) ? [link(persona)] : [])).join(', ')
			]),
		false
	);
}

/** The personas whose Areas hold any of `labels`, each an area's file name or its label, in file order. */
export function pick(personas: Persona[], labels: string[], names: Names): Persona[] {
	const wanted = new Set(
		[...names.areas].flatMap(([name, { label }]) => (labels.includes(name) || labels.includes(label) ? [name] : []))
	);

	return personas.filter((persona) => persona.areas.some((area) => wanted.has(area)));
}

/** The blocks `write` fills in, each between its two markers. */
const BLOCKS = [
	{ what: 'matrix', start: START, end: END, write: matrix },
	{ what: 'areas', start: AREAS_START, end: AREAS_END, write: areasTable }
];

/** `markdown` with its blocks written from its tables and the ones that changed, or what stops that. */
export function rebuild(markdown: string, names: Names): Rebuilt {
	const { personas, problems } = personasIn(markdown, names);

	for (const { what, start, end } of BLOCKS) {
		const at = markdown.indexOf(start);

		if (at === -1 || markdown.indexOf(end) < at)
			problems.push(`no ${what} block: put ${start} and ${end} where it goes`);
	}

	if (personas.length === 0) problems.push('no persona tables');

	for (const [name, { description }] of names.areas) {
		if (description === '') {
			problems.push(
				`${AREAS.folder}/${name}${AREAS.extension} doesn't say what it covers: start it with a # Area: comment`
			);
		}
	}

	if (problems.length > 0) return { markdown, problems, stale: [] };

	let written = markdown;
	const stale: string[] = [];

	for (const { what, start, end, write } of BLOCKS) {
		const from = written.indexOf(start) + start.length;
		const to = written.indexOf(end);
		// Blank lines around the table, so Markdown doesn't read it as part of the comments.
		const block = `\n\n${write(personas, names)}\n\n`;

		if (written.slice(from, to) !== block) stale.push(what);

		written = `${written.slice(0, from)}${block}${written.slice(to)}`;
	}

	return { markdown: written, problems: [], stale };
}

/** What `show` prints for the persona with the heading or anchor `key`: see the header comment. */
export function show(markdown: string, personas: Persona[], key: string): Result {
	const wanted = key.toLowerCase();
	const persona = personas.find((each) => each.name.toLowerCase() === wanted || each.anchor === wanted);
	const reviewing = markdown.search(new RegExp(`^${REVIEWING}$`, 'm'));

	if (!persona) {
		return {
			lines: [`no persona "${key}": name one of these headings`, ...personas.map(({ name }) => `  ${name}`)],
			ok: false
		};
	}

	if (reviewing === -1) return { lines: [`no "${REVIEWING}" section: add it after "## The tables"`], ok: false };

	const inherited = ancestors(persona, personas).map(
		(base) => `## From ${base.name}, which it builds on\n\n${base.section}`
	);

	return { lines: [[persona.section, ...inherited, sectionAt(markdown, reviewing, 2)].join('\n\n')], ok: true };
}

/** Runs a command on the PERSONAS.md in `root`, and gives the lines to print and whether it passed. */
export function run([command, ...extra]: string[], root = '.'): Result {
	const writes = command === 'check' || command === 'write';
	const reads = command === 'pick' || command === 'show';

	if (!(writes && extra.length === 0) && !(reads && extra.length > 0)) return { lines: [USAGE], ok: false };

	const file = join(root, 'PERSONAS.md');
	const markdown = readFileSync(file, 'utf8');
	const names = namesIn(root);
	const fail = (problems: string[]) => ({ lines: problems.map((problem) => `${file}: ${problem}`), ok: false });

	if (reads) {
		const { personas, problems } = personasIn(markdown, names);

		if (problems.length > 0) return fail(problems);

		if (command === 'pick') return { lines: pick(personas, extra, names).map(({ name }) => name), ok: true };

		const shown = show(markdown, personas, extra.join(' '));

		// Only the first line is a problem; the rest list the headings.
		return shown.ok ? shown : { lines: [...fail(shown.lines.slice(0, 1)).lines, ...shown.lines.slice(1)], ok: false };
	}

	const { markdown: written, problems, stale } = rebuild(markdown, names);

	if (problems.length > 0) return fail(problems);

	if (stale.length === 0) return { lines: [], ok: true };

	const blocks = `the ${stale.join(' and the ')}`;

	if (command === 'check') {
		return fail([`${blocks} ${stale.length > 1 ? 'are' : 'is'} out of date: ${FIX}`]);
	}

	writeFileSync(file, written);

	return { lines: [`${file}: wrote ${blocks}`], ok: true };
}
