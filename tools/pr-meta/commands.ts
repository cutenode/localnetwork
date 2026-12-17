// The commands of cli.ts, run from the repository root:
//
//   node tools/pr-meta/cli.ts raises <body-file>...
//       prints each budget raise the pull request bodies in the files declare as a `Budget-Raise:`
//       trailer line, for tools/budgets to read beside the commits' own (.github/actions/budget-base)
//   node tools/pr-meta/cli.ts move [--apply]
//       moves every open pull request's loose metadata lines into its body's table (`moved`), and
//       prints the pull requests it changed. Without --apply it only prints them. Running it again
//       changes nothing. A line that names issues among other words stays where it is.
//   node tools/pr-meta/cli.ts issue
//       prints the LOC issues the pull request with the body in BODY and the branch in BRANCH names,
//       and fails when it names none (.github/workflows/pr-issue.yml)
//   node tools/pr-meta/cli.ts enrich
//       writes the rows a workflow keeps in the table of the open pull requests whose head is the
//       commit of the workflow_run event in GITHUB_EVENT_PATH (enrich.ts, .github/workflows/pr-meta.yml),
//       with GITHUB_TOKEN, and LINEAR_API_KEY for the Linear rows
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { Outcome } from '../outcome.ts';
import { bodyRaises, moved, namedIssues, rowsIn } from './pr-meta.ts';

/** Each open pull request's number and body. */
function openPulls(): { number: number; body: string }[] {
	// SAFETY: gh prints the fields asked for, as JSON.
	const args = ['pr', 'list', '--state', 'open', '--limit', '1000', '--json', 'number,body'];

	return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
}

function move(apply: boolean): Outcome {
	const changed = openPulls().flatMap(({ number, body }) => {
		const after = moved(body);

		if (after === body) return [];

		if (apply) execFileSync('gh', ['pr', 'edit', String(number), '--body-file', '-'], { input: after });

		const rows = rowsIn(after).length - rowsIn(body).length;

		return [`#${number}: ${apply ? 'moved' : 'would move'} ${rows} ${rows === 1 ? 'row' : 'rows'} into the table`];
	});

	return { lines: changed.length === 0 ? ['Every open pull request has its lines in the table.'] : changed, ok: true };
}

/** Runs a command and gives the lines to print and whether it passed. */
export function run([command, ...args]: string[]): Outcome {
	if (command === 'raises' && args.length > 0) {
		const raises = args.flatMap((file) => bodyRaises(readFileSync(file, 'utf8')));

		return { lines: raises.map(({ metric, amount, why }) => `Budget-Raise: ${metric} +${amount}: ${why}`), ok: true };
	}

	if (command === 'issue' && args.length === 0) {
		const issues = namedIssues(process.env.BODY ?? '', process.env.BRANCH ?? '');

		return { lines: issues, ok: issues.length > 0 };
	}

	if (command === 'move' && (args.length === 0 || (args.length === 1 && args[0] === '--apply'))) {
		return move(args[0] === '--apply');
	}

	return {
		lines: ['usage: cli.ts raises <body-file>... | cli.ts move [--apply] | cli.ts issue | cli.ts enrich'],
		ok: false
	};
}
