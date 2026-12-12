// `pnpm bootstrap` and `pnpm bootstrap:<app>`: what gets each app from a fresh clone to running. Each app's
// steps live in apps/<app>.json here, so a new app adds a file. Before any step runs, every tool the
// chosen apps need is checked, and each missing one is named with its install line. The steps then run
// one after another from the repository root, a step two apps share only once, and the first that
// fails stops it, naming its app and command.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

interface Need {
	name: string;
	probe: [string, ...string[]];
	install: string;
}

/** An app's setup file (setup.schema.json), with the app's name. */
export interface App {
	name: string;
	needs: Need[];
	steps: string[];
	next: string;
}

export interface Verdict {
	lines: string[];
	ok: boolean;
}

/** Every app with a setup file under `dir`, by name. */
export const apps = (dir: string): App[] =>
	readdirSync(dir)
		.filter((file) => file.endsWith('.json'))
		.toSorted()
		.map((file) => ({
			name: basename(file, '.json'),
			// SAFETY: tools/schemas/schemas.test.ts holds each file to setup.schema.json, which App mirrors.
			...(JSON.parse(readFileSync(join(dir, file), 'utf8')) as Omit<App, 'name'>)
		}));

// Started rather than looked up on the PATH, so a tool that's installed but not running (Docker) fails too.
const ready = ([command, ...args]: Need['probe'], env: NodeJS.ProcessEnv): boolean =>
	spawnSync(command, args, { env, stdio: 'ignore' }).status === 0;

/** Sets up the apps called `names` (every app when there are none) from `root`. */
export const setup = (names: string[], all: App[], root: string, env = process.env): Verdict => {
	const unknown = names.filter((name) => !all.some((app) => app.name === name));

	if (unknown.length > 0)
		return {
			lines: [`no setup for ${unknown.join(', ')}: pick from ${all.map(({ name }) => name).join(', ')}`],
			ok: false
		};

	const chosen = names.length === 0 ? all : all.filter(({ name }) => names.includes(name));

	const missing = chosen.flatMap(({ name, needs }) =>
		needs.filter(({ probe }) => !ready(probe, env)).map((need) => `${name} needs ${need.name}: ${need.install}`)
	);

	if (missing.length > 0) return { lines: missing, ok: false };

	const ran = new Set<string>();

	for (const { name, steps } of chosen)
		for (const command of steps.filter((step) => !ran.has(step))) {
			console.log(`\n> ${command}`);
			ran.add(command);

			const { status } = spawnSync(command, { shell: true, stdio: 'inherit', cwd: root, env });

			if (status !== 0) return { lines: ['', `bootstrap stopped: ${name}'s step \`${command}\` failed`], ok: false };
		}

	return { lines: ['', 'bootstrap done. Next:', ...chosen.map(({ name, next }) => `  ${name}: ${next}`)], ok: true };
};
