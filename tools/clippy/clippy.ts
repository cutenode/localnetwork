// CI's clippy command, held to the lines the branch changes. The pre-push hook and `pnpm verify:rust`
// run it, so a warning main already has doesn't fail every branch's push until main is fixed:
//
//   node tools/clippy/cli.ts cargo clippy <args> -- -D warnings
//
// It runs the command without `-D warnings`, reading cargo's JSON messages. A warning fails the run
// when its primary span is on a line the branch adds or changes (patch.ts's branchLines), and any
// other warning prints as a note. An error fails it wherever it is.
// Without `-D warnings` a warning in one crate doesn't stop cargo from linting the crates that
// depend on it, so the branch's own warnings there still show. CI runs the command as it's written,
// so main and the merge queue still fail on every warning.
import { dirname, relative, resolve } from 'node:path';
import { filterPaths, selecting } from '../ci-filters.ts';
import type { Outcome } from '../outcome.ts';
import { slashed } from '../coverage/patch.ts';

/** Runs `cargo <args>`, giving back its exit status and what it wrote to stdout. */
export type Cargo = (args: string[]) => { status: number | null; stdout: string };

/**
 * What the branch changes: every file, deleted and untracked ones included (verify's changedFiles),
 * and the lines it adds or changes in each file the diff has (patch.ts's branchLines).
 */
export type Changes = { files: string[]; lines: Map<string, number[]> };

/** A diagnostic's span, as cargo's JSON messages give it. */
type Span = {
	file_name: string;
	line_start: number;
	line_end: number;
	is_primary: boolean;
};

/** What this reads of a cargo JSON message. */
type Message = {
	reason: string;
	message?: { level: string; message: string; rendered: string; spans: Span[] };
};

const USAGE = 'usage: cli.ts cargo clippy <args> -- -D warnings';

const DENY = ['--', '-D', 'warnings'];

/** Runs `command` through `cargo` and holds its warnings to the lines `changes` adds or changes. */
export function clippy(command: string[], changes: Changes, cargo: Cargo): Outcome {
	const [program, subcommand, ...rest] = command;
	const flags = rest.slice(0, -DENY.length);

	const isClippy =
		program === 'cargo' && subcommand === 'clippy' && rest.slice(-DENY.length).join(' ') === DENY.join(' ');

	if (!isClippy) return { lines: [USAGE], ok: false };

	// What ci.yml's locallibrary filter selects is every file the Rust workspaces build from.
	const isRust = selecting(filterPaths('locallibrary'));

	if (!changes.files.some((file) => isRust(file)))
		return { lines: ['clippy: the branch changes nothing the Rust workspaces build from'], ok: true };

	// The span paths start from the workspace's root, which `--manifest-path` can move.
	const at = flags.indexOf('--manifest-path');
	const manifest = at === -1 ? [] : flags.slice(at, at + 2);
	const located = cargo(['locate-project', '--workspace', '--message-format', 'plain', ...manifest]);
	const root = dirname(located.stdout.trim());
	const path = (file: string) => slashed(relative(process.cwd(), resolve(root, file)));

	// A file with changed lines, or one the diff doesn't have but the branch does: a new one git doesn't track yet.
	const isChanged = ({ file_name, line_start, line_end }: Span) => {
		const lines = changes.lines.get(path(file_name));

		return lines === undefined
			? changes.files.includes(path(file_name))
			: lines.some((line) => line >= line_start && line <= line_end);
	};

	const { status, stdout } = cargo(['clippy', '--message-format=json', ...flags]);
	const shown = new Set<string>();
	const [failures, notes]: [string[], string[]] = [[], []];

	for (const line of stdout.split('\n')) {
		// SAFETY: cargo writes one JSON message per line to stdout with --message-format=json.
		const { reason, message } = (line.startsWith('{') ? JSON.parse(line) : { reason: '' }) as Message;

		// --all-targets lints a library's code for its tests too, which repeats each of its warnings.
		if (reason !== 'compiler-message' || message === undefined || shown.has(message.rendered)) continue;

		shown.add(message.rendered);

		if (message.level === 'error') {
			failures.push(message.rendered);
			continue;
		}

		const primaries = message.spans.filter(({ is_primary }) => is_primary);
		const [first] = primaries;

		// A warning with no span is a count of the others.
		if (first === undefined) continue;

		if (primaries.some(isChanged)) failures.push(message.rendered);
		else
			notes.push(
				`note: ${path(first.file_name)}:${first.line_start}: ${message.message}, on a line the branch doesn't change`
			);
	}

	const ok = status === 0 && failures.length === 0;

	const why =
		status === 0 ? `warnings on lines the branch changes: ${failures.length}` : `cargo clippy exited ${status}`;

	return {
		lines: [
			...failures,
			...notes,
			...(notes.length > 0 ? [`clippy: warnings elsewhere, which CI's clippy still fails on: ${notes.length}`] : []),
			ok ? 'clippy: no warnings on lines the branch changes' : `clippy: ${why}`
		],
		ok
	};
}
