import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	ASK,
	AREAS_END,
	AREAS_START,
	type Area,
	areasTable,
	END,
	matrix,
	type Names,
	namesIn,
	personasIn,
	pick,
	rebuild,
	REVIEWING,
	run,
	START,
	USAGE
} from './personas.ts';

const repo = resolve(import.meta.dirname, '../..');

const HEADER = '| Builds on | Uses | Status | Areas | Flags |\n| --- | --- | --- | --- | --- |';

const BODY = `Who they are.\n\n${ASK}\n\n- Blocks: a change that hides what they read.\n`;

type Extra = { areas?: string; flags?: string; body?: string };

// A persona that builds on others adds no tool unless the test gives it one.
const persona = (
	name: string,
	buildsOn = '(base)',
	uses = buildsOn.includes('](#') ? '(inherited only)' : 'Web',
	status = 'built',
	level = '###',
	{ areas = '(none)', flags = '(none)', body = BODY }: Extra = {}
) => `${level} ${name}\n\n${HEADER}\n| ${buildsOn} | ${uses} | ${status} | ${areas} | ${flags} |\n\n${body}`;

const REVIEW = `${REVIEWING}\n\nLook only through their eyes.`;

const file = (...personas: string[]) =>
	`# Personas\n\n${START}\n${END}\n\n${AREAS_START}\n${AREAS_END}\n\n${REVIEW}\n\n## People\n\n${personas.join('\n')}`;

const two = file(
	persona('Visitor', '(base)', 'Web', 'built', '###', { areas: 'web' }),
	persona('Signed in', '[Visitor](#visitor)', 'Plugins', 'built, behind flags', '###', {
		areas: 'web-bookings, web',
		flags: 'spacePages'
	})
);

// An area with `globs`, none of them unclaimed.
const area = (label: string, description = `What ${label} covers.`, ...globs: string[]): Area => ({
	label,
	description,
	globs: globs.map((glob) => ({ glob, unclaimed: false, found: true }))
});

const names: Names = {
	areas: new Map([
		['web', area('web', 'The website.', 'site/**')],
		['web-bookings', area('web: bookings')],
		['web-ui', area('web: ui')]
	]),
	flags: new Set(['spacePages', 'socialHome'])
};

const problems = (markdown: string) => personasIn(markdown, names).problems;

describe('personasIn', () => {
	it('reads each table under a heading, and skips a heading with none', () => {
		const visitor = persona('Visitor');
		const member = persona('Member', '[Visitor](#visitor)', '(inherited only)', 'planned', '####');
		const markdown = file('### A group\n', visitor, member);

		expect(personasIn(markdown, names)).toEqual({
			personas: [
				{
					name: 'Visitor',
					anchor: 'visitor',
					buildsOn: '(base)',
					parents: [],
					uses: ['Web'],
					empty: '',
					inherited: [],
					status: 'built',
					areas: [],
					flags: [],
					// Member's heading is a level down, so it's part of Visitor's section.
					section: `${visitor}\n${member}`.trimEnd()
				},
				{
					name: 'Member',
					anchor: 'member',
					buildsOn: '[Visitor](#visitor)',
					parents: ['visitor'],
					uses: [],
					empty: '(inherited only)',
					inherited: ['Web'],
					status: 'planned',
					areas: [],
					flags: [],
					section: member.trimEnd()
				}
			],
			problems: []
		});
	});

	it('takes (none) and several links', () => {
		const markdown = file(persona('A'), persona('B', '(none)'), persona('C', '[A](#a), [B](#b)'));

		expect(personasIn(markdown, names).personas.map(({ parents }) => parents)).toEqual([[], [], ['a', 'b']]);
		expect(problems(markdown)).toEqual([]);
	});

	it.each([
		['the old header', '### A\n\n| Builds on | Uses | Status |\n| --- | --- | --- |\n| (base) | Web | built |\n'],
		['a short row', `### A\n\n${HEADER}\n| (base) | Web | built | (none) |\n`]
	])('fails %s', (_, markdown) => {
		expect(problems(file(markdown))).toEqual([
			'A: its table needs the header | Builds on | Uses | Status | Areas | Flags | and a row with a cell for each'
		]);
	});

	it("fails a table that isn't right under a heading", () => {
		const markdown = file(persona('A'), `\nSome text.\n\n${HEADER}\n| (base) | Web | built | (none) | (none) |\n`);

		expect(problems(markdown)).toEqual(['1 persona table(s) not right under a ### or #### heading']);
	});

	it.each([
		['', 'A: builds on nothing: say (base) or (none)'],
		['Visitor', 'A: "Visitor" isn\'t (base) or (none) or a link to a persona'],
		['[Visitor](visitor.md)', 'A: "[Visitor](visitor.md)" isn\'t (base) or (none) or a link to a persona'],
		['[Visitor](#visitor)', "A: builds on #visitor, which isn't a persona"]
	])('fails Builds on %j', (buildsOn, problem) => {
		expect(problems(file(persona('A', buildsOn, 'Web')))).toEqual([problem]);
	});

	it.each([
		['', 'A: uses no tool: list its own, or write (inherited only) or (no tools)'],
		['Web, Discord', 'A: "Discord" isn\'t a tool (Web, locallibrary, localtoolbox, Plugins)'],
		['Plugins, Web', 'A: list its tools once each, in the order Web, locallibrary, localtoolbox, Plugins'],
		['Web, Web', 'A: list its tools once each, in the order Web, locallibrary, localtoolbox, Plugins']
	])('fails Uses %j', (uses, problem) => {
		expect(problems(file(persona('A', '(base)', uses)))).toEqual([problem]);
	});

	it.each([
		['', 'A: its status starts with one of built, planned, indirect'],
		['contributor', 'A: its status starts with one of built, planned, indirect'],
		['behind flags', 'A: its status starts with one of built, planned, indirect'],
		[
			'built, partly planned, behind flags',
			'A: after "built", its status takes behind flags, partly planned, in that order'
		],
		['built, soon', 'A: after "built", its status takes behind flags, partly planned, in that order']
	])('fails Status %j', (status, problem) => {
		expect(problems(file(persona('A', '(base)', 'Web', status)))).toEqual([problem]);
	});

	it('reads Areas and Flags, and passes them down to no one', () => {
		const markdown = file(
			persona('A', '(base)', 'Web', 'built', '###', { areas: 'web-bookings, web', flags: 'spacePages, socialHome' }),
			persona('B', '[A](#a)')
		);

		expect(personasIn(markdown, names).personas.map(({ areas, flags }) => ({ areas, flags }))).toEqual([
			{ areas: ['web-bookings', 'web'], flags: ['spacePages', 'socialHome'] },
			{ areas: [], flags: [] }
		]);
		expect(problems(markdown)).toEqual([]);
	});

	it.each([
		[{ areas: '' }, 'A: Areas is empty: list them, or write (none)'],
		[
			{ areas: 'web-booking' },
			'A: Areas names "web-booking", but there\'s no .github/labeler/web-booking.yml: name a file in .github/labeler/'
		],
		[
			{ areas: '(none), web' },
			'A: Areas names "(none)", but there\'s no .github/labeler/(none).yml: name a file in .github/labeler/'
		],
		[{ areas: 'web, web-ui, web' }, 'A: Areas lists "web" twice: list it once'],
		[{ flags: '' }, 'A: Flags is empty: list them, or write (none)'],
		[
			{ flags: 'spacePage' },
			'A: Flags names "spacePage", but there\'s no flags/catalog/spacePage.json: name a file in flags/catalog/'
		],
		[{ flags: 'spacePages, spacePages' }, 'A: Flags lists "spacePages" twice: list it once']
	])('fails %j', (extra, problem) => {
		expect(problems(file(persona('A', '(base)', 'Web', 'built', '###', extra)))).toEqual([problem]);
	});

	it.each([
		['Who they are.\n', 'A: has no **Ask of a change**: add it, with bullets that start Blocks: or Note:'],
		[`${ASK}\n\nNothing yet.\n`, 'A: its **Ask of a change** has no bullet: add one that starts Blocks: or Note:'],
		[
			`${ASK}\n\n**Worries**\n\n- Blocks: a worry, not an ask.\n`,
			'A: its **Ask of a change** has no bullet: add one that starts Blocks: or Note:'
		],
		[
			`${ASK}\n\n#### More\n\n- Blocks: under another heading.\n`,
			'A: its **Ask of a change** has no bullet: add one that starts Blocks: or Note:'
		]
	])('fails the Ask of a change in %j', (body, problem) => {
		expect(problems(file(persona('A', '(base)', 'Web', 'built', '###', { body })))).toEqual([problem]);
	});

	it('fails each Ask of a change bullet that starts with neither Blocks: nor Note:', () => {
		const body = `${ASK}\n\n- Blocks: a change that hides their page.\n- Does it keep their page fast and easy to read?\n- Note:no space\n`;

		expect(problems(file(persona('A', '(base)', 'Web', 'built', '###', { body })))).toEqual([
			'A: the **Ask of a change** bullet "Does it keep their page fast and easy to" needs to start Blocks: or Note:',
			'A: the **Ask of a change** bullet "Note:no space" needs to start Blocks: or Note:'
		]);
	});

	it('passes Blocks: and Note: bullets, and checks none past the next bold line', () => {
		const body = `${ASK}\n\nWhat they ask.\n\n- Blocks: a change that hides their page.\n- Note: a slower page.\n\n**Worries**\n\n- Being seen.\n`;

		expect(problems(file(persona('A', '(base)', 'Web', 'built', '###', { body })))).toEqual([]);
	});

	it('fails two personas with one heading', () => {
		expect(problems(file(persona('A'), persona('A')))).toEqual(['A: two personas have this heading']);
	});

	it('fails each circle of Builds on links once, from its first persona', () => {
		const markdown = file(
			persona('C', '[A](#a)'),
			persona('A', '[B](#b), [Z](#z)'),
			persona('B', '[C](#c)'),
			persona('D', '[D](#d)', 'Web'),
			persona('E', '[A](#a)'),
			persona('Z')
		);

		expect(problems(markdown)).toEqual(['builds on itself: A, then B, then C, then A', 'builds on itself: D, then D']);
	});

	it('passes a persona two others build on', () => {
		const markdown = file(persona('A'), persona('B', '[A](#a)'), persona('C', '[A](#a), [B](#b)'));

		expect(problems(markdown)).toEqual([]);
	});
});

describe('inheritance', () => {
	const inherited = (markdown: string) =>
		Object.fromEntries(personasIn(markdown, names).personas.map((entry) => [entry.name, entry.inherited]));

	it('passes a tool down one level', () => {
		const markdown = file(persona('A'), persona('B', '[A](#a)'));

		expect(inherited(markdown)).toEqual({ A: [], B: ['Web'] });
		expect(problems(markdown)).toEqual([]);
	});

	it('passes tools down every level, each persona adding its own', () => {
		const markdown = file(persona('A'), persona('B', '[A](#a)', 'Plugins'), persona('C', '[B](#b)'));

		expect(inherited(markdown)).toEqual({ A: [], B: ['Web'], C: ['Web', 'Plugins'] });
		expect(problems(markdown)).toEqual([]);
	});

	it('takes tools from both of two bases', () => {
		const markdown = file(persona('A'), persona('B', '(base)', 'locallibrary'), persona('C', '[A](#a), [B](#b)'));

		expect(inherited(markdown).C).toEqual(['Web', 'locallibrary']);
		expect(problems(markdown)).toEqual([]);
	});

	it('fails a tool listed and inherited, naming the nearest base that lists it', () => {
		const markdown = file(persona('A'), persona('B', '[A](#a)', 'Plugins'), persona('C', '[B](#b)', 'Web, Plugins'));

		expect(problems(markdown)).toEqual([
			'C: Web is inherited from A: remove it from Uses',
			'C: Plugins is inherited from B: remove it from Uses'
		]);
	});

	it('names the nearest base when two list the tool', () => {
		const markdown = file(persona('A'), persona('B', '[A](#a)', 'Web'), persona('C', '[B](#b)', 'Web'));

		expect(problems(markdown)).toEqual([
			'B: Web is inherited from A: remove it from Uses',
			'C: Web is inherited from B: remove it from Uses'
		]);
	});

	it('passes a base with no tools, and the personas on it list their own', () => {
		const markdown = file(persona('A', '(base)', '(no tools)'), persona('B', '[A](#a)', 'Web'));

		expect(inherited(markdown)).toEqual({ A: [], B: [] });
		expect(problems(markdown)).toEqual([]);
	});

	it('fails (no tools) on a persona that inherits a tool', () => {
		const markdown = file(persona('A'), persona('B', '[A](#a)', '(no tools)'));

		expect(problems(markdown)).toEqual(['B: inherits Web, so write (inherited only) instead of (no tools)']);
	});

	it('fails (inherited only) on a persona that inherits nothing', () => {
		const markdown = file(persona('A', '(base)', '(inherited only)'), persona('B', '[A](#a)'));

		expect(problems(markdown)).toEqual([
			'A: inherits no tool, so write (no tools) instead of (inherited only)',
			'B: inherits no tool, so write (no tools) instead of (inherited only)'
		]);
	});
});

describe('matrix', () => {
	it('marks its own tools yes and inherited ones inherited, its columns padded', () => {
		expect(matrix(personasIn(two, names).personas).split('\n')).toEqual([
			'| Persona                 | Builds on           | Web       | locallibrary | localtoolbox | Plugins | Status              |',
			'| ----------------------- | ------------------- | --------- | ------------ | ------------ | ------- | ------------------- |',
			'| [Visitor](#visitor)     | (base)              | yes       |              |              |         | built               |',
			'| [Signed in](#signed-in) | [Visitor](#visitor) | inherited |              |              | yes     | built, behind flags |'
		]);
	});
});

describe('areasTable', () => {
	it('lists every area, sorted, with its label, what it covers, its paths and the personas that list it', () => {
		expect(areasTable(personasIn(two, names).personas, names).split('\n')).toEqual([
			'| Area | Label | Covers | Paths | Personas |',
			'| --- | --- | --- | --- | --- |',
			'| web | web | The website. | [`site/`](site/) | [Visitor](#visitor), [Signed in](#signed-in) |',
			'| web-bookings | web: bookings | What web: bookings covers. |  | [Signed in](#signed-in) |',
			'| web-ui | web: ui | What web: ui covers. |  |  |'
		]);
	});

	const pathsOf = (...globs: Area['globs']) =>
		areasTable([], { areas: new Map([['a', { label: 'a', description: 'A.', globs }]]), flags: new Set() })
			.split('\n')[2]
			.split(' | ')[3];

	const plain = (...globs: string[]) => pathsOf(...globs.map((glob) => ({ glob, unclaimed: false, found: true })));

	it('groups globs by the folder each starts in, linking it, in the order they come', () => {
		expect(plain('site/src/lib/bookings.*', 'site/**', 'site/src/lib/x.ts', 'site/src/lib/y/**')).toBe(
			'[`site/src/lib/`](site/src/lib/): `bookings.*`, `x.ts`<br>[`site/`](site/)<br>[`site/src/lib/y/`](site/src/lib/y/)'
		);
	});

	it.each([
		[['package.json', '**/kit*.ts'], '`package.json`, `**/kit*.ts`'],
		[
			['kits/*/package.json', 'kits/x/{src,tests}/**'],
			'[`kits/`](kits/): `*/package.json`<br>[`kits/x/`](kits/x/): `{src,tests}/**`'
		],
		[
			['crates/a/**', '!crates/a/src/{b,c}.rs'],
			'[`crates/a/`](crates/a/)<br>[`crates/a/src/`](crates/a/src/): `!{b,c}.rs`'
		]
	])('shows %j as %j', (globs, expected) => {
		expect(plain(...globs)).toBe(expected);
	});

	it("links no folder that isn't in the repository", () => {
		expect(
			pathsOf(
				{ glob: 'gone/**', unclaimed: false, found: false },
				{ glob: 'gone/x.ts', unclaimed: false, found: false }
			)
		).toBe('`gone/`: `**`, `x.ts`');
	});

	it("marks a catch-all's unclaimed files", () => {
		expect(
			pathsOf(
				{ glob: 'crates/a/**', unclaimed: true, found: true },
				{ glob: 'third-party/**', unclaimed: false, found: true }
			)
		).toBe('[`crates/a/`](crates/a/): `**` unclaimed<br>[`third-party/`](third-party/)');
	});
});

describe('pick', () => {
	const markdown = file(
		persona('A', '(base)', 'Web', 'built', '###', { areas: 'web-ui' }),
		persona('B'),
		persona('C', '(base)', 'Web', 'built', '###', { areas: 'web-bookings, web-ui' }),
		persona('D', '(base)', 'Web', 'built', '###', { areas: 'web' })
	);

	const picked = (labels: string[]) =>
		pick(personasIn(markdown, names).personas, labels, names).map(({ name }) => name);

	it.each([
		[['web-bookings'], ['C']],
		[['web: bookings'], ['C']],
		[
			['web: ui', 'web'],
			['A', 'C', 'D']
		],
		[
			['web', 'web: ui'],
			['A', 'C', 'D']
		],
		[['bug', 'web: epk'], []]
	])('picks %j as %j, by file name or label, in file order', (labels, expected) => {
		expect(picked(labels)).toEqual(expected);
	});
});

describe('rebuild', () => {
	it('writes both blocks between their markers, and again changes nothing', () => {
		const { personas } = personasIn(two, names);
		const { markdown, problems: found, stale } = rebuild(two, names);

		expect(found).toEqual([]);
		expect(stale).toEqual(['matrix', 'areas']);
		expect(markdown).toBe(
			two
				.replace(`${START}\n`, `${START}\n\n${matrix(personas)}\n\n`)
				.replace(`${AREAS_START}\n`, `${AREAS_START}\n\n${areasTable(personas, names)}\n\n`)
		);
		expect(rebuild(markdown, names)).toEqual({ markdown, problems: [], stale: [] });
	});

	it('names only the block that changed', () => {
		const { markdown } = rebuild(two, names);
		const edited = markdown.replace('| web-bookings |', '| web-booking |');

		expect(rebuild(edited, names)).toEqual({ markdown, problems: [], stale: ['areas'] });
	});

	it("fails an area that doesn't say what it covers, and writes nothing", () => {
		const unsaid: Names = { ...names, areas: new Map([...names.areas, ['web-epk', area('web: epk', '')]]) };

		expect(rebuild(two, unsaid)).toEqual({
			markdown: two,
			problems: [".github/labeler/web-epk.yml doesn't say what it covers: start it with a # Area: comment"],
			stale: []
		});
	});

	const matrixGone = `no matrix block: put ${START} and ${END} where it goes`;
	const areasGone = `no areas block: put ${AREAS_START} and ${AREAS_END} where it goes`;

	it.each([
		['no matrix markers', two.replace(`${START}\n${END}\n`, ''), matrixGone],
		['only the matrix start', two.replace(END, ''), matrixGone],
		['the matrix end first', two.replace(`${START}\n${END}`, `${END}\n${START}`), matrixGone],
		['no area markers', two.replace(`${AREAS_START}\n${AREAS_END}\n`, ''), areasGone],
		['the area end first', two.replace(`${AREAS_START}\n${AREAS_END}`, `${AREAS_END}\n${AREAS_START}`), areasGone]
	])('fails with %s', (_, markdown, problem) => {
		expect(rebuild(markdown, names)).toEqual({ markdown, problems: [problem], stale: [] });
	});

	it('fails a file with no persona tables', () => {
		expect(rebuild(file(), names).problems).toEqual(['no persona tables']);
	});

	it('leaves the file as it was when a table is wrong', () => {
		const markdown = file(persona('A', '[B](#b)', 'Web'));

		expect(rebuild(markdown, names)).toEqual({
			markdown,
			problems: ["A: builds on #b, which isn't a persona"],
			stale: []
		});
	});
});

describe('namesIn', () => {
	it("reads the repository's labels, what each covers, the crates that name them, and the flags", () => {
		const { areas, flags } = namesIn(repo);

		expect(areas.get('web-bookings')?.label).toBe('web: bookings');
		expect(areas.get('localtoolbox-playlist-to-text')?.label).toBe('localtoolbox: playlist to text');
		expect([...areas.values()].filter(({ description }) => description === '')).toEqual([]);
		expect(areas.get('locallibrary-drives')?.globs).toContainEqual({
			glob: 'crates/loclib-disk/**',
			unclaimed: false,
			found: true
		});
		expect(flags.has('spacePages')).toBe(true);
	});
});

describe('run', () => {
	const start = process.cwd();
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'personas-'));
		process.chdir(dir);
		mkdirSync('.github/labeler', { recursive: true });
		mkdirSync('flags/catalog', { recursive: true });
		writeFileSync('.github/labeler/web.yml', '# Area: The website.\n"web":\n  - changed-files:\n');
		writeFileSync(
			'.github/labeler/web-bookings.yml',
			[
				'# Area: Booking inquiries',
				'# and their threads.',
				'#',
				'# Calendars too.',
				'"web: bookings":',
				'  - changed-files:',
				'      - unclaimed-files-in:',
				'          - "site/src/**"',
				'      - any-glob-to-any-file:',
				'          - "site/src/lib/bookings.*"',
				''
			].join('\n')
		);
		writeFileSync('.github/labeler/web-epk.yml', '# Area: Not written yet.\n"web: epk":\n');
		writeFileSync('flags/catalog/spacePages.json', '{}\n');
	});
	afterEach(() => {
		process.chdir(start);
		rmSync(dir, { recursive: true });
	});

	it('reads each area by its file name, with its label, what it covers and its globs', () => {
		expect(namesIn('.')).toEqual({
			areas: new Map([
				[
					'web-bookings',
					{
						label: 'web: bookings',
						description: 'Booking inquiries and their threads.',
						globs: [
							{ glob: 'site/src/**', unclaimed: true, found: false },
							{ glob: 'site/src/lib/bookings.*', unclaimed: false, found: false }
						]
					}
				],
				['web-epk', area('web: epk', 'Not written yet.')],
				['web', area('web', 'The website.')]
			]),
			flags: new Set(['spacePages'])
		});
	});

	it("stops on an area's file the labeler can't read, as the labeler does", () => {
		writeFileSync('.github/labeler/unlabelled.yml', '# Area: Not written yet.\n');

		expect(() => namesIn('.')).toThrow('.github/labeler/unlabelled.yml: has no label');
	});

	it('keeps the folder of a glob that leaves files out, as the labeler reads it', () => {
		mkdirSync('site/src', { recursive: true });
		writeFileSync(
			'.github/labeler/web-epk.yml',
			'# Area: Press kits.\n"web: epk":\n  - changed-files:\n      - all-globs-to-all-files:\n          - "!site/src/**/x.ts"\n'
		);

		expect(namesIn('.').areas.get('web-epk')?.globs).toEqual([
			{ glob: '!site/src/**/x.ts', unclaimed: false, found: true }
		]);
	});

	it('adds the folder of each crate in the Cargo workspace that names an area in its Cargo.toml', () => {
		const crate = (folder: string, labels: string) => {
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, 'Cargo.toml'), `[package.metadata.localnetwork]\nlabels = ${labels}\n`);
		};

		writeFileSync('Cargo.toml', '[workspace]\nmembers = ["app", "crates/*"]\n');
		crate('app', '["web"]');
		crate('crates/one', '["web: bookings", "web"]');
		crate('crates/two', '[]');
		mkdirSync('crates/no-manifest');

		const { areas } = namesIn('.');

		expect(areas.get('web')?.globs).toEqual([
			{ glob: 'app/**', unclaimed: false, found: true },
			{ glob: 'crates/one/**', unclaimed: false, found: true }
		]);
		expect(areas.get('web-bookings')?.globs).toEqual([
			{ glob: 'site/src/**', unclaimed: true, found: false },
			{ glob: 'site/src/lib/bookings.*', unclaimed: false, found: false },
			{ glob: 'crates/one/**', unclaimed: false, found: true }
		]);
	});

	it('check fails on stale blocks and names the fix, which write makes', () => {
		writeFileSync('PERSONAS.md', two);

		expect(run(['check'])).toEqual({
			lines: ['PERSONAS.md: the matrix and the areas are out of date: run `node tools/personas/cli.ts write`'],
			ok: false
		});
		expect(readFileSync('PERSONAS.md', 'utf8')).toBe(two);
		expect(run(['write'])).toEqual({ lines: ['PERSONAS.md: wrote the matrix and the areas'], ok: true });
		expect(run(['check'])).toEqual({ lines: [], ok: true });
		expect(run(['write'])).toEqual({ lines: [], ok: true });
	});

	it("check fails on an area's file that doesn't say what it covers", () => {
		writeFileSync('PERSONAS.md', two);
		writeFileSync('.github/labeler/web-ui.yml', '# Shared pieces.\n"web: ui":\n  - changed-files:\n');

		expect(run(['check'])).toEqual({
			lines: ["PERSONAS.md: .github/labeler/web-ui.yml doesn't say what it covers: start it with a # Area: comment"],
			ok: false
		});
	});

	it('check fails on one stale block, naming it', () => {
		writeFileSync('PERSONAS.md', rebuild(two, namesIn('.')).markdown.replace('| yes       |', '| no        |'));

		expect(run(['check'])).toEqual({
			lines: ['PERSONAS.md: the matrix is out of date: run `node tools/personas/cli.ts write`'],
			ok: false
		});
	});

	it.each([['check'], ['write'], ['pick', 'web'], ['show', 'A']])(
		'%s names each problem and writes nothing',
		(...command) => {
			const markdown = file(persona('A', '(base)', 'Discord'));
			writeFileSync('PERSONAS.md', markdown);

			expect(run(command)).toEqual({
				lines: ['PERSONAS.md: A: "Discord" isn\'t a tool (Web, locallibrary, localtoolbox, Plugins)'],
				ok: false
			});
			expect(readFileSync('PERSONAS.md', 'utf8')).toBe(markdown);
		}
	);

	it('pick prints the personas for any of the labels, by label or file name, in file order', () => {
		writeFileSync(
			'PERSONAS.md',
			file(
				persona('A', '(base)', 'Web', 'built', '###', { areas: 'web' }),
				persona('B', '(base)', 'Web', 'built', '###', { areas: 'web-bookings' }),
				persona('C')
			)
		);

		expect(run(['pick', 'web: bookings', 'web'])).toEqual({ lines: ['A', 'B'], ok: true });
		expect(run(['pick', 'web-bookings'])).toEqual({ lines: ['B'], ok: true });
		expect(run(['pick', 'documentation'])).toEqual({ lines: [], ok: true });
	});

	describe('show', () => {
		const a = persona('A');
		const b = persona('B', '[A](#a)');
		const c = persona('Two words', '[B](#b), [A](#a)');

		beforeEach(() => writeFileSync('PERSONAS.md', file(a, b, c)));

		it.each([[['Two', 'words']], [['two words']], [['TWO WORDS']], [['two-words']]])(
			'prints the persona for %j, then each it builds on once, nearest first, then how to review',
			(key) => {
				expect(run(['show', ...key])).toEqual({
					lines: [
						[
							c.trimEnd(),
							`## From B, which it builds on\n\n${b.trimEnd()}`,
							`## From A, which it builds on\n\n${a.trimEnd()}`,
							REVIEW
						].join('\n\n')
					],
					ok: true
				});
			}
		);

		it('prints a base with only how to review', () => {
			expect(run(['show', 'a'])).toEqual({ lines: [`${a.trimEnd()}\n\n${REVIEW}`], ok: true });
		});

		it('fails an unknown persona, listing the headings', () => {
			expect(run(['show', 'Nobody'])).toEqual({
				lines: ['PERSONAS.md: no persona "Nobody": name one of these headings', '  A', '  B', '  Two words'],
				ok: false
			});
		});

		it('fails without the section on reviewing', () => {
			writeFileSync('PERSONAS.md', file(a).replace(REVIEW, ''));

			expect(run(['show', 'A'])).toEqual({
				lines: [`PERSONAS.md: no "${REVIEWING}" section: add it after "## The tables"`],
				ok: false
			});
		});
	});

	it.each([[[]], [['fix']], [['check', 'extra']], [['write', 'extra']], [['pick']], [['show']]])(
		'prints its usage for %j',
		(args) => {
			expect(run(args)).toEqual({ lines: [USAGE], ok: false });
		}
	);

	it("holds for the repository's PERSONAS.md", () => {
		expect(run(['check'], repo).lines).toEqual([]);
	});
});
