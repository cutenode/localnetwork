// How `pnpm policy` runs its checks: each under a heading, every one even after a failure, then a line
// for each saying whether it passed, so one run shows every problem.

export interface Check {
	/** The heading, and the check's name in the summary. */
	name: string;
	/** What `docker run` runs: the image, then its arguments. */
	args: string[];
	/** Leaves out the check's own output. */
	quiet?: boolean;
	/** Mounts the repository writable, for a check that rewrites files. */
	writes?: boolean;
}

/** Runs `check` and returns its exit status, null when it didn't exit on its own. */
export type Run = (check: Check) => number | null;

/** Runs every check in order with `run`, writing headings and the summary with `log`, and says whether all passed. */
export function runChecks(checks: Check[], run: Run, log: (line: string) => void): boolean {
	const passed = checks.map((check) => {
		log(`\n> ${check.name}`);

		return run(check) === 0;
	});

	log('');
	checks.forEach(({ name }, at) => log(`  ${passed[at] ? 'passed' : 'failed'}  ${name}`));

	return passed.every(Boolean);
}
