// The root's verify scripts: each checks what it needs (tools.ts), then runs its steps in steps.json
// one after another from the repository root, going on past a failure, and ends with a line for each
// step saying whether it passed, failed or was skipped, how long it took, and the command that reruns
// it alone, then what the run left unchecked. tools/policy/apps.rego holds the steps to CI's
// (tools/policy/inputs.ts gives conftest the file).
//
// A step that passed on the same inputs (inputs.ts) in the last day isn't run again, so a rerun after
// a failure runs only what failed and what its changes reach (passes.ts). VERIFY_ALL=1, which `--all`
// sets, runs every step anyway.
import { spawnSync } from 'node:child_process';
import { inputKey, treeEntries, workingTree } from './inputs.ts';
import { plan } from './nextest.ts';
import { cacheable, earlier, keep } from './passes.ts';
import { steps } from './scripts.ts';
import { preflight, versions } from './tools.ts';

export interface Verdict {
	lines: string[];
	ok: boolean;
}

interface Outcome {
	command: string;
	status: 'passed' | 'failed' | 'skipped' | 'earlier';
	seconds: number;
	/** When an earlier run passed it. */
	at?: string;
}

// With the environment the tool check saw, so a step runs the tools it found.
const step = (command: string, env: NodeJS.ProcessEnv): Outcome => {
	console.log(`\n> ${command}`);

	const start = performance.now();
	const { status } = spawnSync(command, { shell: true, stdio: 'inherit', env });

	return { command, status: status === 0 ? 'passed' : 'failed', seconds: (performance.now() - start) / 1000 };
};

const line = ({ command, status, seconds, at }: Outcome): string =>
	`  ${status.padEnd(7)} ${seconds.toFixed(1).padStart(6)}s  ${command}${at === undefined ? '' : ` (passed ${at.slice(0, 16).replace('T', ' ')} UTC)`}`;

/** Runs `script`'s steps, once every tool it needs is on `env`'s PATH. */
export const verify = (script: string, from = steps, env = process.env): Verdict => {
	const commands = from.get(script);

	if (commands === undefined) return { lines: [`tools/verify/steps.json has no ${script}`], ok: false };

	const { problems, notes, skipped } = preflight(script, env);

	if (problems.length > 0) return { lines: problems, ok: false };

	const tree = workingTree();
	const entries = treeEntries(tree);
	const outside = [`node ${process.version}`, ...versions(script, env), ...notes];
	const keyOn = (files: string[], command: string) => inputKey(script, command, files, outside, env);

	const outcomes = commands.map((command): Outcome => {
		if (skipped.includes(command)) return { command, status: 'skipped', seconds: 0 };

		const key = keyOn(entries, command);
		const isCached = cacheable(command);
		const pass = env.VERIFY_ALL === '1' || !isCached ? undefined : earlier(key);

		if (pass !== undefined) return { command, status: 'earlier', seconds: pass.seconds, at: pass.at };

		const how = plan(command, key, env);
		const outcome = { ...step(how.command, how.env), command };

		how.after(outcome.status === 'passed');

		// Kept only while its files are still the ones it ran on.
		if (outcome.status === 'passed' && isCached && keyOn(treeEntries(workingTree()), command) === key)
			keep(key, { command, tree, at: new Date().toISOString(), seconds: outcome.seconds });

		return outcome;
	});

	const count = (status: Outcome['status']) => outcomes.filter((outcome) => outcome.status === status).length;
	const [failed, left, before] = [count('failed'), count('skipped'), count('earlier')];

	const verdict =
		failed > 0
			? `${failed} of ${outcomes.length} steps failed`
			: left > 0
				? `${outcomes.length - left} passed, ${left} skipped`
				: 'every step passed';

	const reused =
		before > 0 ? `; ${outcomes.length - left - before} ran, ${before} passed earlier on the same inputs` : '';

	return {
		lines: ['', `${script}: ${verdict}${reused}`, ...outcomes.map(line), ...notes.map((note) => `note: ${note}`)],
		ok: failed === 0
	};
};
