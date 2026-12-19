import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { pruneTo } from './og-fonts.ts';

let root: string;

const write = (path: string) => {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), path.endsWith('package.json') ? '{}' : path);
};

/** Every file under `dir`, relative to it. */
const tree = (dir: string) =>
	readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => relative(join(root, dir), join(entry.parentPath, entry.name)))
		.toSorted();

// A `pnpm deploy` output's layout: each package in node_modules/.pnpm, linked from node_modules.
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'og-fonts-'));
	write('package.json');

	for (const [link, store, files] of [
		['@fontsource/onest', '.pnpm/@fontsource+onest@5/node_modules/@fontsource/onest', ['LICENSE', 'index.css']],
		['@iconify-json/noto', '.pnpm/@iconify-json+noto@1/node_modules/@iconify-json/noto', ['icons.json', 'chars.json']],
		['sharp', '.pnpm/sharp@0/node_modules/sharp', ['index.js']]
	] as const) {
		write(`node_modules/${store}/package.json`);

		for (const file of files) write(`node_modules/${store}/${file}`);

		for (const weight of [400, 900]) write(`node_modules/${store}/files/a-${weight}.woff`);

		mkdirSync(dirname(join(root, 'node_modules', link)), { recursive: true });
		symlinkSync(join(root, 'node_modules', store), join(root, 'node_modules', link));
	}
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

it('cuts each package the files are in down to them, its manifest and license, and leaves other packages alone', () => {
	// Cut where it is, never moved: a Docker build can't rename a directory an earlier layer wrote.
	const onest = () => statSync(join(root, 'node_modules/@fontsource/onest/files')).ino;
	const before = onest();

	expect(pruneTo(root, ['@fontsource/onest/files/a-400.woff', '@iconify-json/noto/icons.json'])).toBe(
		'kept the 2 files the cards read of 2 packages'
	);

	expect(tree('node_modules/@fontsource/onest')).toEqual(['LICENSE', 'files/a-400.woff', 'package.json']);
	expect(tree('node_modules/@iconify-json/noto')).toEqual(['icons.json', 'package.json']);
	expect(tree('node_modules/sharp')).toEqual(['files/a-400.woff', 'files/a-900.woff', 'index.js', 'package.json']);
	expect(readdirSync(join(root, 'node_modules/.pnpm/@fontsource+onest@5/node_modules/@fontsource'))).toEqual(['onest']);
	expect(onest()).toBe(before);
});

it('fails on a file that is missing, naming it, and cuts nothing', () => {
	expect(() => pruneTo(root, ['@fontsource/onest/files/a-400.woff', '@fontsource/onest/files/a-700.woff'])).toThrow(
		`${root} is missing files the cards read:\n@fontsource/onest/files/a-700.woff`
	);

	expect(existsSync(join(root, 'node_modules/@fontsource/onest/files/a-900.woff'))).toBe(true);
});

it('fails on a package that is missing', () => {
	expect(() => pruneTo(root, ['@fontsource/noto-sans/files/a-400.woff'])).toThrow(
		'is missing files the cards read:\n@fontsource/noto-sans/files/a-400.woff'
	);
});
