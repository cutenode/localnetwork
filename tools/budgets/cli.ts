// The command line of budgets.ts, baseline.ts, key.ts and creep.ts, which say what they do.
// baseline.ts and key.ts need the root's dependencies, so each module is only loaded for its own
// commands.
import { report } from '../outcome.ts';

async function commands(command: string | undefined) {
	if (command === 'baseline') return import('./baseline.ts');

	if (command === 'key') return import('./key.ts');

	if (command === 'creep') return import('./creep.ts');

	return import('./budgets.ts');
}

const { run } = await commands(process.argv[2]);

report(await run(process.argv.slice(2)));
