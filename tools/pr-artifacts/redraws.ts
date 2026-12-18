// web-screenshots.yml draws every story again over the branch's saved screenshots. This keeps only
// the ones whose bytes changed, which are what `screenshots:pull` would commit, as `before/<path>`
// (the branch's) and `after/<path>` (drawn) under `out`, for pr-artifacts.yml's page. A story
// that's gone has only a before, and a new one only an after.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const SHOTS = ':(glob)**/__screenshots__/**/*.png';

/** Writes the changed screenshots under `app` to `out`, and returns their paths from `app`. */
export const collect = (app: string, out: string): string[] => {
	const git = (...args: string[]) => execFileSync('git', args, { cwd: app, maxBuffer: 1 << 30 });

	const list = (...args: string[]) =>
		git(...args, '-z', '--', SHOTS)
			.toString()
			.split('\0')
			.filter(Boolean);

	const changed = list('diff', '--relative', '--name-only', '--no-renames', 'HEAD');
	const added = list('ls-files', '--others', '--exclude-standard');

	/** Where `path` goes on `side`, with its folder made. */
	const target = (side: string, path: string) => {
		const file = join(out, side, path);

		mkdirSync(dirname(file), { recursive: true });

		return file;
	};

	for (const path of changed) writeFileSync(target('before', path), git('show', `HEAD:./${path}`));

	for (const path of [...changed, ...added])
		if (existsSync(join(app, path))) copyFileSync(join(app, path), target('after', path));

	return [...changed, ...added].toSorted();
};
