import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import type { Picture } from '@sveltejs/enhanced-img';
import type { Plugin } from 'vite';

/**
 * The tools' captures in Storybook and its tests, as files encoded once rather than on the machine that runs them:
 * sharp encodes the same capture to different pixels on an arm64 Mac and on CI's x64 runners, so a story's screenshot
 * depended on where its tests ran. `pnpm fixtures:captures` (scripts/capture-fixtures.ts) encodes each `?enhanced`
 * import in a Linux container and writes the picture enhanced-img makes of it to `captures.json`, with the AVIF files,
 * the format Chromium picks from every `<picture>`, in `static/captures/`, which Storybook serves (main.ts).
 */

/** Each import's picture, by `captureKey`, and the hash of the capture it was encoded from. */
export type CaptureFixtures = Record<string, { source: string; picture: Picture }>;

/** The app's folder, which the keys are relative to. */
export const APP = resolve(import.meta.dirname, '..');

export const MANIFEST = `${import.meta.dirname}/captures.json`;

export const FILES = `${import.meta.dirname}/static/captures`;

/** Where Storybook serves `FILES`. */
export const FILES_URL = '/captures/';

/** An import's key: its file from the app's folder, then its query. */
export const captureKey = (file: string, query: string) => `${relative(APP, file).replaceAll('\\', '/')}?${query}`;

/** An import's path and its query, without the `?`. */
export const splitQuery = (specifier: string): [path: string, query: string] => {
	const at = specifier.indexOf('?');

	return at < 0 ? [specifier, ''] : [specifier.slice(0, at), specifier.slice(at + 1)];
};

export const isEnhanced = (query: string) => new URLSearchParams(query).has('enhanced');

export const sourceHash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

const PREFIX = '\0capture:';

/** Answers each `?enhanced` import with its committed picture, and fails on one that has none or whose capture has
 *  changed since, instead of encoding it here. A dev server with it serves the files at `FILES_URL`, as Storybook does
 *  from its static folder. */
export const captures = (): Plugin => ({
	name: 'captures',
	enforce: 'pre',
	configureServer(server) {
		server.middlewares.use(FILES_URL, (req, res, next) => {
			const file = join(FILES, basename(req.url ?? ''));

			if (!existsSync(file)) return next();

			res.setHeader('Content-Type', `image/${extname(file).slice(1)}`);
			createReadStream(file).pipe(res);
		});
	},
	async resolveId(source, importer) {
		const [path, query] = splitQuery(source);

		if (!isEnhanced(query)) return null;

		const file = await this.resolve(path, importer, { skipSelf: true });

		// A module id that vite-imagetools' filter (a path ending in an image's extension) doesn't take.
		return file && PREFIX + encodeURIComponent(captureKey(file.id, query));
	},
	load(id) {
		if (!id.startsWith(PREFIX)) return null;

		const key = decodeURIComponent(id.slice(PREFIX.length));
		const file = resolve(APP, key.slice(0, key.indexOf('?')));
		// SAFETY: scripts/capture-fixtures.ts writes the manifest as CaptureFixtures.
		const fixture = (JSON.parse(readFileSync(MANIFEST, 'utf8')) as CaptureFixtures)[key];

		this.addWatchFile(file);
		this.addWatchFile(MANIFEST);

		if (fixture?.source !== sourceHash(file))
			throw new Error(
				`${key} ${fixture ? 'changed since it was encoded' : 'has no encoded files'}: run \`pnpm fixtures:captures\``
			);

		return `export default ${JSON.stringify(fixture.picture)};`;
	}
});
