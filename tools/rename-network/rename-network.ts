// Moves every lexicon of ours from computer.localnetwork.* to dev.prty.* (LOC-1707): prty.dev is the
// lexicon authority, and nothing has launched, so the old names aren't kept anywhere. A branch from
// before the rename runs `pnpm rename:network`, commits, then merges main.
//
// In every tracked text file it rewrites `computer.localnetwork` to `dev.prty`, the lexicon folders
// (`lexicons/computer/localnetwork/` to `lexicons/dev/prty/`, `lexicons/computer` to `lexicons/dev`),
// and the namespace `lex build` generates from them (`localnetwork` from lexicons/computer.ts becomes
// `prty` from lexicons/dev.ts). Then it moves every file whose path names them, staging what it
// changed. It never commits, and running it again changes nothing.
//
// The ADRs are left alone, since they record what was decided under the old names, and so are links
// into GitHub at a commit, whose paths are that commit's.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const SKIPPED = ['docs/adr/', 'apps/locallibrary/docs/adr/', 'tools/rename-network/'];

// A link to a file at a commit: https://github.com/<owner>/<repo>/blob/<sha>/<path>.
const PINNED = /https:\/\/github\.com\/[^\s)\]>"'`]+?\/(?:blob|tree)\/[0-9a-f]{7,40}\/[^\s)\]>"'`]*/g;

// The generated namespace, imported as `import type { localnetwork } from '…/lexicons/computer.ts'`.
const NAMESPACE_IMPORT = /import type \{ localnetwork \} from '([^']*)lexicons\/computer\.ts'/g;

// A use of that namespace: `localnetwork.dj.set.Main`, not `dev.prty.dj` or the localnetwork.computer domain.
const NAMESPACE_USE = /(?<![\w.$'"`/-])localnetwork\.(?!computer\b)(?=[a-z])/g;

/**
 * What locallibrary's permission set is called under dev.prty. A set may only grant what's in its own NSID group, so
 * it can't sit in locallibrary/ while it grants dj.* records (LOC-1707). One name here moves its id and its file.
 */
export const PUBLISHING_SET = 'locallibraryPublishing';

const renamePaths = (text: string, set: string) =>
	text
		.replaceAll('computer.localnetwork', 'dev.prty')
		.replaceAll(/\bcomputer\/localnetwork\b/g, 'dev/prty')
		.replaceAll(/\blexicons\/computer\b/g, 'lexicons/dev')
		.replaceAll("join(lexicons, 'computer')", "join(lexicons, 'dev')")
		.replaceAll('dev.prty.locallibraryPublishing', `dev.prty.${set}`)
		.replaceAll('prty/locallibraryPublishing.json', `prty/${set.replaceAll('.', '/')}.json`);

/** `text` with the old names rewritten, outside links at a commit, with `set` as the publishing set's name. */
export const rewrite = (text: string, set = PUBLISHING_SET) => {
	const importsNamespace = text.search(NAMESPACE_IMPORT) !== -1;

	let out = '';
	let at = 0;

	for (const link of text.matchAll(PINNED)) {
		out += renamePaths(text.slice(at, link.index), set) + link[0];
		at = link.index + link[0].length;
	}

	out += renamePaths(text.slice(at), set);

	if (!importsNamespace) return out;

	return out
		.replaceAll(
			/import type \{ localnetwork \} from '([^']*)lexicons\/dev\.ts'/g,
			"import type { prty } from '$1lexicons/dev.ts'"
		)
		.replaceAll(NAMESPACE_USE, 'prty.');
};

/** Where a tracked file moves to: its path with the old names rewritten. */
export const moved = (path: string, set = PUBLISHING_SET) => renamePaths(path, set);

/** Renames everything in the worktree at `root`, and returns the paths it changed or moved there. */
export const renameNetwork = (root: string, log: (line: string) => void, set = PUBLISHING_SET) => {
	const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

	// Regular files only (mode 100644 or 100755), not links or submodules, and not ones deleted in the worktree.
	const entries = git('ls-files', '-s', '-z')
		.split('\0')
		.filter((entry) => entry.startsWith('1006') || entry.startsWith('1007'))
		.map((entry) => entry.slice(entry.indexOf('\t') + 1));

	const tracked = [...new Set(entries)].filter(
		(path) => !SKIPPED.some((prefix) => path.startsWith(prefix)) && existsSync(join(root, path))
	);

	const changed: string[] = [];

	for (const path of tracked) {
		const bytes = readFileSync(join(root, path));

		if (bytes.includes(0)) continue;

		const text = bytes.toString('utf8');
		const next = rewrite(text, set);

		if (next === text) continue;

		writeFileSync(join(root, path), next);
		changed.push(path);
	}

	const moves = tracked.flatMap((path) => (moved(path, set) === path ? [] : [[path, moved(path, set)] as const]));

	for (const [from, to] of moves) {
		mkdirSync(dirname(join(root, to)), { recursive: true });
		git('mv', from, to);
	}

	// The renamed folders (lexicons/computer, an xrpc route's), whose generated copies (gitignored, made again by
	// `pnpm generate`) would otherwise stay under the old names. A file of yours there keeps its folder.
	const folderOf = (path: string) => {
		const parts = path.split('/');

		return parts
			.slice(1)
			.map((_, i) => parts.slice(0, i + 1).join('/'))
			.find((folder) => moved(folder, set) !== folder);
	};

	const vacated = [...new Set(moves.flatMap(([from]) => folderOf(from) ?? []))];

	if (vacated.length > 0) git('clean', '-fdqX', '--', ...vacated);

	// Git leaves the emptied folders. Each one's parent holds its renamed twin, so it never empties too.
	const prune = (folder: string): boolean => {
		const left = readdirSync(folder, { withFileTypes: true }).filter(
			(entry) => !(entry.isDirectory() && prune(join(folder, entry.name)))
		);

		if (left.length === 0) rmdirSync(folder);

		return left.length === 0;
	};

	for (const folder of vacated) if (existsSync(join(root, folder))) prune(join(root, folder));

	const touched = [...new Set([...changed.map((path) => moved(path, set)), ...moves.map(([, to]) => to)])];

	if (touched.length > 0) git('add', '--', ...touched);

	log(
		touched.length === 0
			? 'nothing to rename'
			: `rewrote ${changed.length} files and moved ${moves.length}, all staged; nothing is committed`
	);

	return touched;
};
