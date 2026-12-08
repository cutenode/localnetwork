import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Picture } from '@sveltejs/enhanced-img';
import { FILES_URL, isEnhanced, splitQuery } from '../../.storybook/captures.ts';

/** An `?enhanced` import: the file it names and its query. */
export type CaptureImport = { file: string; query: string };

const IMPORT = /\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

/** Every `?enhanced` import in the TypeScript and Svelte files under `dir`, once each. */
export const findImports = (dir: string): CaptureImport[] => {
	const found = new Map<string, CaptureImport>();

	// Files only: a screenshot folder is named like the stories file it holds the shots of.
	for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile() || !/\.(?:ts|svelte)$/.test(entry.name)) continue;

		const from = join(entry.parentPath, entry.name);

		for (const [, specifier = ''] of readFileSync(from, 'utf8').matchAll(IMPORT)) {
			const [path, query] = splitQuery(specifier);

			if (!isEnhanced(query)) continue;

			// The stories resolve it as Vite does (.storybook/captures.ts), which for a relative path is the same.
			if (!path.startsWith('.')) throw new Error(`${from}: import ${specifier} by a relative path`);

			const file = resolve(dirname(from), path);

			found.set(`${file}?${query}`, { file, query });
		}
	}

	return [...found.values()];
};

const IMAGETOOLS_URL = /\/@imagetools\/([0-9a-f]+)/g;

/**
 * A picture as the stories get it, its files at `FILES_URL` named by imagetools id and format, and the ids of the
 * ones in `format`, which are the ones to keep.
 */
export const fixtureOf = (picture: Picture, format: string) => {
	const formats = new Map(
		Object.entries(picture.sources).flatMap(([name, srcset]) =>
			[...srcset.matchAll(IMAGETOOLS_URL)].map(([, id = '']) => [id, name] as const)
		)
	);

	const named = JSON.stringify(picture).replaceAll(IMAGETOOLS_URL, (_, id: string) => {
		const name = formats.get(id);

		// enhanced-img makes two widths or more of each format, so its fallback file is in a source too.
		if (!name) throw new Error(`${id} is in no source of ${JSON.stringify(picture)}`);

		return `${FILES_URL}${id}.${name}`;
	});

	// SAFETY: it's `picture` written out with only its URLs' text replaced.
	return {
		picture: JSON.parse(named) as Picture,
		ids: [...formats].flatMap(([id, name]) => (name === format ? [id] : []))
	};
};
