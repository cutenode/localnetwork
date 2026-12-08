import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findImports, fixtureOf } from './capture-fixtures.ts';

let root: string;

const write = (path: string, text = '') => {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), text);
};

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'capture-fixtures-'));
});

afterEach(() => rmSync(root, { recursive: true }));

describe('findImports', () => {
	it("finds each `?enhanced` import once, as the file it names, in TypeScript and Svelte files' imports only", () => {
		write(
			'lib/tools/one.ts',
			`import a from './captures/a.png?enhanced&w=2560;960';\nimport b from './captures/b.png?enhanced';\nimport raw from './notes.md?raw';\nconst c = import('./captures/c.png?enhanced');`
		);
		write('lib/tools/two.svelte', `<script>import a from './captures/a.png?enhanced&w=2560;960';</script>`);
		write('lib/tools/types.d.ts', `declare module '*.png?enhanced&w=2560;960' {}`);
		write('lib/tools/notes.md', `import x from './captures/x.png?enhanced';`);
		// A screenshot folder, named like the stories file it holds the shots of.
		mkdirSync(join(root, 'lib/tools/__screenshots__/one.stories.svelte'), { recursive: true });

		expect(findImports(root).toSorted((x, y) => x.file.localeCompare(y.file))).toEqual([
			{ file: join(root, 'lib/tools/captures/a.png'), query: 'enhanced&w=2560;960' },
			{ file: join(root, 'lib/tools/captures/b.png'), query: 'enhanced' },
			{ file: join(root, 'lib/tools/captures/c.png'), query: 'enhanced' }
		]);
	});

	it('refuses an import by an alias, which the stories would resolve and this would not', () => {
		write('lib/tools/one.ts', `import a from '#lib/tools/captures/a.png?enhanced';`);

		expect(() => findImports(root)).toThrow(/#lib\/tools\/captures\/a\.png\?enhanced by a relative path/);
	});
});

describe('fixtureOf', () => {
	const picture = {
		sources: {
			avif: '/@imagetools/a1 960w, /@imagetools/a2 2560w',
			webp: '/@imagetools/b1 960w, /@imagetools/b2 2560w',
			jpeg: '/@imagetools/c1 960w, /@imagetools/c2 2560w'
		},
		img: { src: '/@imagetools/c2', w: 2560, h: 1600 }
	};

	it('names every file by its id and format under the stories URL, and keeps the ones in the format asked for', () => {
		expect(fixtureOf(picture, 'avif')).toEqual({
			picture: {
				sources: {
					avif: '/captures/a1.avif 960w, /captures/a2.avif 2560w',
					webp: '/captures/b1.webp 960w, /captures/b2.webp 2560w',
					jpeg: '/captures/c1.jpeg 960w, /captures/c2.jpeg 2560w'
				},
				img: { src: '/captures/c2.jpeg', w: 2560, h: 1600 }
			},
			ids: ['a1', 'a2']
		});
	});

	it('fails on a file in no source, whose format it can not tell', () => {
		expect(() => fixtureOf({ ...picture, img: { ...picture.img, src: '/@imagetools/d1' } }, 'avif')).toThrow(
			/d1 is in no source/
		);
	});
});
