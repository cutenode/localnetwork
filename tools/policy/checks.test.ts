import { describe, expect, it } from 'vitest';
import { type Check, runChecks } from './checks.ts';

const checks: Check[] = [
	{ name: 'opa fmt', args: ['opa', 'fmt'] },
	{ name: 'regal lint', args: ['regal', 'lint'] },
	{ name: 'opa test', args: ['opa', 'test'] }
];

/** The output of running `checks` where each exits with its status in `statuses`, with a line for each run. */
const outcome = (statuses: (number | null)[]) => {
	const lines: string[] = [];

	const ok = runChecks(
		checks,
		(check) => {
			lines.push(`ran ${check.args.join(' ')}`);

			return statuses[checks.indexOf(check)];
		},
		(line) => lines.push(line)
	);

	return { lines, ok };
};

describe('runChecks', () => {
	it('runs each check under its heading and passes when all do', () => {
		expect(outcome([0, 0, 0])).toEqual({
			lines: [
				'\n> opa fmt',
				'ran opa fmt',
				'\n> regal lint',
				'ran regal lint',
				'\n> opa test',
				'ran opa test',
				'',
				'  passed  opa fmt',
				'  passed  regal lint',
				'  passed  opa test'
			],
			ok: true
		});
	});

	it('runs the checks after a failure and names each failure in the summary', () => {
		const { lines, ok } = outcome([1, 0, null]);

		expect(ok).toBe(false);
		expect(lines).toContain('ran opa test');
		expect(lines.slice(-3)).toEqual(['  failed  opa fmt', '  passed  regal lint', '  failed  opa test']);
	});
});
