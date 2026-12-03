// `node tools/queue/cli.ts`, on a merge queue group: prints `tested=true` or `tested=false` for the
// step's outputs, and why to the log. windows.ts says what it compares. `node tools/queue/cli.ts
// passes ...` prints a pull request's pass keys (passes.ts), and only it loads the root's
// dependencies: the merge queue's step runs on Node alone.
import { execFileSync } from 'node:child_process';
import { windowsTested } from './windows.ts';

async function passes() {
	const { run } = await import('./passes.ts');
	const { lines, ok } = run(process.argv.slice(2));

	for (const line of lines) console.log(line);

	process.exitCode = ok ? 0 : 1;
}

function windows() {
	const { GITHUB_REPOSITORY: repo = '', GITHUB_SHA: sha = '', WORKFLOWS_CHANGED: workflowsChanged } = process.env;

	const verdict = windowsTested({ sha, repo, workflowsChanged }, (path) =>
		execFileSync('gh', ['api', `repos/${repo}/${path}`], { encoding: 'utf8', maxBuffer: 1 << 28 })
	);

	console.error(
		verdict.tested
			? `::notice title=Windows skipped::${verdict.run} passed it on the same files`
			: `::notice title=Windows runs::${verdict.why}`
	);

	process.stdout.write(`tested=${verdict.tested}\n`);
}

await (process.argv[2] === 'passes' ? passes() : windows());
