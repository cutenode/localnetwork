import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

// fonts.css copies its @font-face rules from the Fontsource packages to keep only the subsets the site needs. A copy
// without its unicode-range claims every character, and one left behind by a package bump stops matching its file,
// so each rule's range is checked against the package's own.

/** One @font-face rule: the woff2 file it loads and its unicode-range, spaces removed. */
type Face = { file: string; range: string | undefined };

const faces = (css: string): Face[] =>
	[...css.matchAll(/@font-face\s*{([^}]*)}/g)].flatMap(([, body]) => {
		const file = /url\(([^)]+\.woff2)\)/.exec(body)?.[1];

		if (!file) return [];

		return [{ file, range: /unicode-range:([^;]+);/.exec(body)?.[1].replaceAll(/\s/g, '') }];
	});

const fontsCss = join(import.meta.dirname, '../../../../../packages/ui/src/fonts.css');

const css = readFileSync(fontsCss, 'utf8');

const copied = faces(css);

/** The Fallback faces, which draw a local font until the real one arrives, as [family, rule body]. */
const fallbacks = [...css.matchAll(/@font-face\s*{([^}]*font-family:\s*'([^']+ Fallback)'[^}]*)}/g)].map(
	([, body, family]) => [family, body] as const
);

/** The ranges a package's root stylesheets give each face, by file name. */
const packageFaces = (dir: string) =>
	new Map(
		readdirSync(dir)
			.filter((name) => name.endsWith('.css'))
			.flatMap((name) => faces(readFileSync(join(dir, name), 'utf8')))
			// A single-subset stylesheet (latin-400.css) leaves the range out, as its only face needs none.
			.filter((face) => face.range)
			.map((face) => [basename(face.file), face.range])
	);

describe('fonts.css', () => {
	it('loads some faces', () => {
		expect(copied.length).toBeGreaterThan(0);
	});

	it.each(copied.map((face) => [basename(face.file), face] as const))(
		"gives %s its package's unicode-range",
		(name, face) => {
			// src is ../files/<name>.woff2 inside the package, relative to fonts.css.
			const packageDir = dirname(dirname(join(dirname(fontsCss), face.file)));
			const ranges = packageFaces(packageDir);

			expect(ranges.has(name), `${name} is in ${packageDir}`).toBe(true);
			expect(face.range).toBeDefined();
			expect(face.range).toBe(ranges.get(name));
		}
	);

	// A package's own stylesheet brings every subset it has (JetBrains Mono's adds Cyrillic, Greek and Vietnamese), each
	// an @font-face rule in every page's CSS, so the theme loads its faces only through fonts.css.
	it('is the only way the theme loads a face', () => {
		const theme = readFileSync(join(dirname(fontsCss), 'theme.css'), 'utf8');

		expect(theme.match(/@import\s+'@fontsource[^']*'/g) ?? []).toEqual([]);
		expect(theme).toContain("@import './fonts.css';");
		expect(copied.map((face) => basename(face.file))).toEqual(
			expect.arrayContaining(['jetbrains-mono-latin-ext-wght-normal.woff2', 'jetbrains-mono-latin-wght-normal.woff2'])
		);
	});

	it('has a Fallback face for the title and the heading face', () => {
		expect(fallbacks).toHaveLength(2);
	});

	// Linux and ChromeOS have no Arial, so a face naming only Arial is skipped there and titles reflow when the real face
	// lands. Liberation Sans and Arimo have Arial's metrics, so the same size-adjust and overrides fit them.
	it.each(fallbacks)('names Arial Bold and its metric clones in %s', (_, body) => {
		for (const name of ['Arial Bold', 'Liberation Sans Bold', 'Arimo Bold']) expect(body).toContain(`local('${name}')`);
	});
});
