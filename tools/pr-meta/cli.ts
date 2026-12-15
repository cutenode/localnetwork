// The command line of commands.ts, which says what each command does. `enrich` talks to GitHub and
// Linear, so it's started here, with the clients enrich.ts is tested with stand-ins for.
import { readFileSync } from 'node:fs';
import { GITHUB, LINEAR, client } from '../linear/graphql.ts';
import { repoLabels } from '../linear/labels.ts';
import { report } from '../outcome.ts';
import { appDiagrams } from '../readmes/readmes.ts';
import { run } from './commands.ts';
import { enrich } from './enrich.ts';

const args = process.argv.slice(2);

if (args.length === 1 && args[0] === 'enrich') {
	const key = process.env.LINEAR_API_KEY ?? '';
	const log = (line: string) => process.stdout.write(`${line}\n`);

	if (key === '') log('::notice::LINEAR_API_KEY is not set, so the Linear rows stay as they were.');

	try {
		await enrich(JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8')), {
			github: client(fetch, GITHUB, `bearer ${process.env.GITHUB_TOKEN ?? ''}`),
			linear: key === '' ? undefined : client(fetch, LINEAR, key),
			labels: repoLabels(),
			diagrams: appDiagrams(),
			log
		});
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
} else {
	report(run(args));
}
