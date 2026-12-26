import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { moved, renameNetwork, rewrite } from './rename-network.ts';

describe('rewrite', () => {
	it.each([
		['an NSID', "const NS = 'computer.localnetwork' as const;", "const NS = 'dev.prty' as const;"],
		['a record type', '"$type": "computer.localnetwork.dj.set"', '"$type": "dev.prty.dj.set"'],
		['a ref', '"ref": "computer.localnetwork.defs#link"', '"ref": "dev.prty.defs#link"'],
		['a scope', 'include:computer.localnetwork.permissions', 'include:dev.prty.permissions'],
		[
			'an encoded script id',
			'/admin/scripts/record.index%3Acomputer.localnetwork.show',
			'/admin/scripts/record.index%3Adev.prty.show'
		],
		[
			'a lexicon file',
			'include_str!("../../lexicons/computer/localnetwork/dj/set.json")',
			'include_str!("../../lexicons/dev/prty/dj/set.json")'
		],
		['a folder under the lexicons', 'root.join("computer/localnetwork/dj")', 'root.join("dev/prty/dj")'],
		['the lexicons folder', "glob: 'lexicons/computer/**/*.json'", "glob: 'lexicons/dev/**/*.json'"],
		[
			'the lexicon roots',
			"[join(lexicons, 'computer'), join(lexicons, 'network')]",
			"[join(lexicons, 'dev'), join(lexicons, 'network')]"
		],
		[
			'a HappyView import',
			"from 'happyview:lexicons/computer.localnetwork.directory.defs'",
			"from 'happyview:lexicons/dev.prty.directory.defs'"
		],
		[
			'a link on main',
			'(https://github.com/cutenode/localnetwork/tree/main/lexicons/computer/localnetwork)',
			'(https://github.com/cutenode/localnetwork/tree/main/lexicons/dev/prty)'
		]
	])('renames %s', (_, before, after) => {
		expect(rewrite(before)).toBe(after);
	});

	it('renames the generated namespace where a file imports it', () => {
		const before = [
			"import type { localnetwork } from '#lib/lexicons/computer.ts';",
			'',
			'/** A set (`computer.localnetwork.dj.set`), served from localnetwork.computer. */',
			'export type DjSet = LexiconRead<Set, localnetwork.dj.set.Main>;'
		].join('\n');

		expect(rewrite(before)).toBe(
			[
				"import type { prty } from '#lib/lexicons/dev.ts';",
				'',
				'/** A set (`dev.prty.dj.set`), served from localnetwork.computer. */',
				'export type DjSet = LexiconRead<Set, prty.dj.set.Main>;'
			].join('\n')
		);
	});

	it('leaves the word localnetwork alone in a file that does not import the namespace', () => {
		const text = 'The localnetwork.dj group, at localnetwork.computer.';

		expect(rewrite(text)).toBe(text);
	});

	it('leaves the localnetwork.computer domain alone', () => {
		const text = 'https://happyview.localnetwork.computer and _lexicon.localnetwork.computer';

		expect(rewrite(text)).toBe(text);
	});

	it('leaves links into GitHub at a commit as they are, and renames around them', () => {
		const link =
			'https://github.com/cutenode/localnetwork/blob/2f9d6c93a/lexicons/computer/localnetwork/staff/flag.json#L6';

		const before = `a \`computer.localnetwork.staff.flag\` record ([staff/flag.json](${link})) in lexicons/computer/`;

		expect(rewrite(before)).toBe(`a \`dev.prty.staff.flag\` record ([staff/flag.json](${link})) in lexicons/dev/`);
	});

	it('names the publishing set as given, and keeps its name by default', () => {
		const before =
			'include:computer.localnetwork.locallibraryPublishing in lexicons/computer/localnetwork/locallibraryPublishing.json';

		expect(rewrite(before, 'locallibrary.publishing')).toBe(
			'include:dev.prty.locallibrary.publishing in lexicons/dev/prty/locallibrary/publishing.json'
		);
		expect(rewrite(before)).toBe(
			'include:dev.prty.locallibraryPublishing in lexicons/dev/prty/locallibraryPublishing.json'
		);
	});

	it('changes nothing the second time', () => {
		const once = rewrite(
			"import type { localnetwork } from './lexicons/computer.ts';\nlocalnetwork.epk.content.Main; lexicons/computer/localnetwork/epk.json"
		);

		expect(rewrite(once)).toBe(once);
	});
});

describe('moved', () => {
	it.each([
		['lexicons/computer/localnetwork/dj/set.json', 'lexicons/dev/prty/dj/set.json'],
		[
			'apps/web/happyview/src/lexicons/computer/localnetwork/show.index.ts',
			'apps/web/happyview/src/lexicons/dev/prty/show.index.ts'
		],
		[
			'apps/web/src/routes/xrpc/computer.localnetwork.flags.getFlags/+server.ts',
			'apps/web/src/routes/xrpc/dev.prty.flags.getFlags/+server.ts'
		],
		['apps/web/src/lib/dj.ts', 'apps/web/src/lib/dj.ts']
	])('moves %s to %s', (from, to) => {
		expect(moved(from)).toBe(to);
	});

	it('moves the publishing set to the file its name gives', () => {
		expect(moved('lexicons/computer/localnetwork/locallibraryPublishing.json', 'locallibrary.publishing')).toBe(
			'lexicons/dev/prty/locallibrary/publishing.json'
		);
	});
});

describe('renameNetwork', () => {
	let repo: string;

	const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });

	const write = (path: string, text: string | Buffer) => {
		mkdirSync(dirname(join(repo, path)), { recursive: true });
		writeFileSync(join(repo, path), text);
	};

	const read = (path: string) => readFileSync(join(repo, path), 'utf8');

	const run = () => {
		const log: string[] = [];

		return { touched: renameNetwork(repo, (line) => log.push(line)), log };
	};

	// Everything a run could change: the index, the worktree and what's untracked.
	const state = () => [git('ls-files', '--stage'), git('diff'), git('status', '--porcelain')].join('\0');

	const SET = '{ "lexicon": 1, "id": "computer.localnetwork.dj.set" }\n';
	const ADR = 'We publish computer.localnetwork.* from the root account.\n';
	const BINARY = Buffer.from([0, 1, 2, ...Buffer.from('computer.localnetwork')]);

	beforeEach(() => {
		repo = mkdtempSync(join(tmpdir(), 'rename-network-'));
		git('init', '-q');
		write('lexicons/computer/localnetwork/dj/set.json', SET);
		write('apps/web/src/routes/xrpc/computer.localnetwork.flags.getFlags/+server.ts', 'export const GET = () => {};\n');
		write('docs/adr/0001-lexicons.md', ADR);
		write('fixture.bin', BINARY);
		write('README.md', 'Nothing to rename.\n');
		write('.gitignore', '*.generated.json\n');
		write('gone.md', 'computer.localnetwork\n');
		symlinkSync('lexicons/computer/localnetwork/dj/set.json', join(repo, 'set.json'));
		git('add', '-A');
		// Generated copies in old folders, one with no tracked file, and a tracked file deleted in the worktree.
		write('lexicons/computer/localnetwork/dj/set.generated.json', SET);
		write('lexicons/computer/localnetwork/epk/content.generated.json', SET);
		rmSync(join(repo, 'gone.md'));
	});

	afterEach(() => rmSync(repo, { recursive: true, force: true }));

	it('rewrites and moves what names the old lexicons, and stages it', () => {
		const { touched, log } = run();

		expect(touched.toSorted()).toEqual([
			'apps/web/src/routes/xrpc/dev.prty.flags.getFlags/+server.ts',
			'lexicons/dev/prty/dj/set.json'
		]);
		expect(read('lexicons/dev/prty/dj/set.json')).toBe('{ "lexicon": 1, "id": "dev.prty.dj.set" }\n');
		expect(existsSync(join(repo, 'lexicons/computer'))).toBe(false);
		expect(existsSync(join(repo, 'apps/web/src/routes/xrpc/computer.localnetwork.flags.getFlags'))).toBe(false);
		expect(git('diff', '--name-only')).toBe('gone.md\n');
		expect(git('ls-files').split('\n').filter(Boolean).toSorted()).toEqual([
			'.gitignore',
			'README.md',
			'apps/web/src/routes/xrpc/dev.prty.flags.getFlags/+server.ts',
			'docs/adr/0001-lexicons.md',
			'fixture.bin',
			'gone.md',
			'lexicons/dev/prty/dj/set.json',
			'set.json'
		]);
		expect(log).toEqual(['rewrote 1 files and moved 2, all staged; nothing is committed']);
	});

	it('keeps an old folder that still holds a file of yours, and removes the emptied ones beside it', () => {
		write('lexicons/computer/localnetwork/booking/inquiry.json', SET);
		git('add', '-A');
		write('apps/web/src/routes/xrpc/computer.localnetwork.flags.getFlags/notes.txt', 'mine\n');
		write('lexicons/computer/localnetwork/dj/notes.txt', 'mine\n');

		run();

		expect(read('apps/web/src/routes/xrpc/computer.localnetwork.flags.getFlags/notes.txt')).toBe('mine\n');
		expect(read('lexicons/computer/localnetwork/dj/notes.txt')).toBe('mine\n');
		expect(existsSync(join(repo, 'lexicons/computer/localnetwork/booking'))).toBe(false);
		expect(existsSync(join(repo, 'lexicons/computer/localnetwork/dj/set.generated.json'))).toBe(false);
	});

	it('renames a file named after a lexicon in place, and keeps the generated files beside it', () => {
		write('fuzz/seeds/computer.localnetwork.dj.set.json', SET);
		git('add', '-A');
		write('fuzz/seeds/other.generated.json', SET);

		run();

		expect(read('fuzz/seeds/dev.prty.dj.set.json')).toBe('{ "lexicon": 1, "id": "dev.prty.dj.set" }\n');
		expect(read('fuzz/seeds/other.generated.json')).toBe(SET);
	});

	it('moves the publishing set under the name given, once', () => {
		write(
			'lexicons/computer/localnetwork/locallibraryPublishing.json',
			'{ "id": "computer.localnetwork.locallibraryPublishing" }\n'
		);
		git('add', '-A');

		renameNetwork(repo, () => {}, 'locallibrary.publishing');
		const before = state();
		renameNetwork(repo, () => {}, 'locallibrary.publishing');

		expect(read('lexicons/dev/prty/locallibrary/publishing.json')).toBe(
			'{ "id": "dev.prty.locallibrary.publishing" }\n'
		);
		expect(state()).toBe(before);
	});

	it('leaves the ADRs, binary files, links and deleted files alone', () => {
		run();

		expect(read('docs/adr/0001-lexicons.md')).toBe(ADR);
		expect(readFileSync(join(repo, 'fixture.bin'))).toEqual(BINARY);
		expect(git('ls-files', '-s', 'set.json')).toMatch(/^120000 /);
		expect(git('status', '--porcelain', 'gone.md')).toBe('AD gone.md\n');
	});

	it('changes nothing the second time', () => {
		run();
		const before = state();

		const { touched, log } = run();

		expect(touched).toEqual([]);
		expect(state()).toBe(before);
		expect(log).toEqual(['nothing to rename']);
	});
});
