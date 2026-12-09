// `node tools/linear/cli.ts check | apply | event`, from the repository root, with a Linear API key
// in LINEAR_API_KEY. setup.ts says what check and apply do, and event.ts what event does, which
// .github/workflows/linear.yml runs with GitHub's event in GITHUB_EVENT_PATH. The key is only ever
// sent to Linear, never printed.
import { readFileSync } from 'node:fs';
import { onEvent } from './event.ts';
import { GITHUB, LINEAR, client } from './graphql.ts';
import { repoLabels } from './labels.ts';
import { apply, check } from './setup.ts';

const command = process.argv[2] ?? '';

const key = process.env.LINEAR_API_KEY ?? '';

const log = (line: string) => process.stdout.write(`${line}\n`);

const ports = { linear: client(fetch, LINEAR, key), labels: repoLabels(), log };

try {
	if (!['check', 'apply', 'event'].includes(command)) {
		console.error('Usage: node tools/linear/cli.ts check | apply | event');
		process.exitCode = 1;
	} else if (key === '') {
		// A fork's pull request, or a repository without the secret: nothing to do, and nothing fails.
		log('::notice::LINEAR_API_KEY is not set, so Linear was left as it is.');
		process.exitCode = command === 'event' ? 0 : 1;
	} else if (command === 'event') {
		const payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8'));

		const github = client(fetch, GITHUB, `bearer ${process.env.GITHUB_TOKEN ?? ''}`);

		await onEvent(payload, { ...ports, github, repository: process.env.GITHUB_REPOSITORY ?? '' });
	} else {
		process.exitCode = (await (command === 'check' ? check : apply)(ports)) ? 0 : 1;
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
