// The command line of .github/workflows/pr-artifacts.yml and web-screenshots.yml:
//
//   node tools/pr-artifacts/cli.ts plan               what to publish for the run in GITHUB_EVENT_PATH (plan.ts)
//   node tools/pr-artifacts/cli.ts page <dir> <out>   that run's pages from its artifacts in <dir>, to <out>/<name>.html (page.ts)
//   node tools/pr-artifacts/cli.ts redraws <app> <out> the screenshots a redraw changed under <app> (redraws.ts)
//   node tools/pr-artifacts/cli.ts previews <head> <base> <out>  the share cards that differ between two draws (previews.ts)
//
// plan and page write what the workflow's next steps read to GITHUB_OUTPUT: plan the pull requests,
// commit, run and artifacts, and page the folder it wrote, each only when there is one. Each command
// loads only its own modules: web-ci.yml runs previews with a pull request's base installed, whose
// root packages may not have the pages' renderers.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Payload } from './plan.ts';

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
	const { GITHUB, client } = await import('../linear/graphql.ts');
	const { plan } = await import('./plan.ts');
	const planned = await plan(payload(), client(fetch, GITHUB, `bearer ${process.env.GITHUB_TOKEN ?? ''}`));

	if (planned === undefined) log('No open pull request has this run as its head, or the run makes no page.');
	else {
		const { pulls, sha, run, artifacts } = planned;

		log(`${artifacts} for ${pulls.map((pull) => `#${pull}`).join(', ')}`);
		output({ pulls: pulls.join(' '), sha, run: `${run}`, artifacts });
	}
} else if (command === 'page' && args.length === 2) {
	const { page } = await import('./page.ts');
	const { kindsOf } = await import('./plan.ts');
	const [dir, out] = args;
	const { workflow_run: run } = payload();

	const pages = kindsOf(run).flatMap((kind) => {
		const html = page(kind, dir, run);

		return html === undefined ? [] : [{ file: join(out, `${kind.name}.html`), html }];
	});

	mkdirSync(out, { recursive: true });

	for (const { file, html } of pages) {
		writeFileSync(file, html);
		log(`Wrote ${file} (${html.length} characters).`);
	}

	if (pages.length === 0) log('The artifacts hold nothing to show, so there is no page.');
	else output({ pages: out });
} else if (command === 'redraws' && args.length === 2) {
	const { collect } = await import('./redraws.ts');
	const [app, out] = args;

	for (const path of collect(app, out)) log(path);
} else if (command === 'previews' && args.length === 3) {
	const { collect } = await import('./previews.ts');
	const [head, base, out] = args;

	for (const name of collect(head, base, out)) log(name);
} else {
	console.error('usage: cli.ts plan | page <dir> <out> | redraws <app> <out> | previews <head> <base> <out>');
	process.exitCode = 1;
}
