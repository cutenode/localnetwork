// The command line of .github/workflows/pr-artifacts.yml and web-screenshots.yml:
//
//   node tools/pr-artifacts/cli.ts plan               what to publish for the run in GITHUB_EVENT_PATH (plan.ts)
//   node tools/pr-artifacts/cli.ts page <dir> <out>   that run's page from its artifacts in <dir> (page.ts)
//   node tools/pr-artifacts/cli.ts redraws <app> <out> the screenshots a redraw changed under <app> (redraws.ts)
//
// plan and page write what the workflow's next steps read to GITHUB_OUTPUT: plan the pull requests,
// commit, run, artifacts and page name, and page the file it wrote, each only when there is one.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { GITHUB, client } from '../linear/graphql.ts';
import { page } from './page.ts';
import { type Payload, kindOf, plan } from './plan.ts';
import { collect } from './redraws.ts';

const [command, ...args] = process.argv.slice(2);

const output = (values: Record<string, string>) =>
	appendFileSync(
		process.env.GITHUB_OUTPUT ?? '',
		Object.entries(values)
			.map(([key, value]) => `${key}=${value}\n`)
			.join('')
	);

const log = (line: string) => process.stdout.write(`${line}\n`);

const payload = (): Payload => JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8'));

if (command === 'plan' && args.length === 0) {
	const planned = await plan(payload(), client(fetch, GITHUB, `bearer ${process.env.GITHUB_TOKEN ?? ''}`));

	if (planned === undefined) log('No open pull request has this run as its head, or the run makes no page.');
	else {
		const { pulls, sha, run, artifacts, name } = planned;

		log(`${name} from ${artifacts} for ${pulls.map((pull) => `#${pull}`).join(', ')}`);
		output({ pulls: pulls.join(' '), sha, run: `${run}`, artifacts, name });
	}
} else if (command === 'page' && args.length === 2) {
	const [dir, out] = args;
	const { workflow_run: run } = payload();
	const kind = kindOf(run);
	const html = kind === undefined ? undefined : page(kind, dir, run);

	if (html === undefined) log('The artifacts hold no story, so there is no page.');
	else {
		writeFileSync(out, html);
		log(`Wrote ${out} (${html.length} characters).`);
		output({ file: out });
	}
} else if (command === 'redraws' && args.length === 2) {
	const [app, out] = args;

	for (const path of collect(app, out)) log(path);
} else {
	console.error('usage: cli.ts plan | page <dir> <out> | redraws <app> <out>');
	process.exitCode = 1;
}
