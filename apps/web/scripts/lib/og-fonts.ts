import { readdirSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';

/** What a package keeps besides the files it's cut to: its manifest, which resolving a file needs, and its license. */
const ALWAYS = ['package.json', 'LICENSE'];

/** `@scope/name` or `name`, from a path into a package such as `@scope/name/files/a.woff`. */
const packageName = (path: string) =>
	path
		.split('/')
		.slice(0, path.startsWith('@') ? 2 : 1)
		.join('/');

/**
 * Cuts each package `files` reach into, as installed under `root` (a `pnpm deploy` output), down to those files plus its
 * manifest and license, and says how many it kept. Every file is resolved first, so a missing one fails the run with
 * nothing cut. The rest are deleted where they are: in a Docker build, `root` comes from an earlier layer, and overlayfs
 * refuses to rename a directory from one (EXDEV).
 */
export function pruneTo(root: string, files: string[]): string {
	const resolve = createRequire(join(root, 'package.json')).resolve;
	const missing: string[] = [];
	const kept = new Map<string, Set<string>>();

	for (const file of files) {
		let resolved: string;

		try {
			resolved = realpathSync(resolve(file));
		} catch {
			missing.push(file);
			continue;
		}

		const dir = dirname(realpathSync(resolve(`${packageName(file)}/package.json`)));
		const paths = kept.get(dir) ?? new Set(ALWAYS);

		kept.set(dir, paths.add(relative(dir, resolved)));
	}

	if (missing.length) throw new Error(`${root} is missing files the cards read:\n${missing.join('\n')}`);

	for (const [dir, paths] of kept) {
		for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
			const path = join(entry.parentPath, entry.name);

			if (entry.isFile() && !paths.has(relative(dir, path))) rmSync(path);
		}
	}

	return `kept the ${files.length} files the cards read of ${kept.size} packages`;
}
