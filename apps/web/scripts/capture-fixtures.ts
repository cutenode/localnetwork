/**
 * Encodes the tools' captures for Storybook and its tests (.storybook/captures.ts) once, in a Linux container on CI's
 * platform with the app's own sharp, and writes them to `.storybook/captures.json` and `.storybook/static/captures/`.
 * Run it after adding or changing a capture or an `?enhanced` import, and commit what it writes:
 *
 *   pnpm fixtures:captures
 */
import { execFileSync } from 'node:child_process';
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { findPackageJSON } from 'node:module';
import { join, relative } from 'node:path';
import type { Picture } from '@sveltejs/enhanced-img';
import { APP, captureKey, FILES, MANIFEST, sourceHash, type CaptureFixtures } from '../.storybook/captures.ts';
import { NPM_CACHE } from '../.storybook/screens-browser.ts';
import { findImports, fixtureOf } from './lib/capture-fixtures.ts';

const IMAGE = 'node:24.23.0-bookworm-slim';

/** The format kept: Chromium shows the first `<source>` it can, and each picture lists AVIF first. */
const FORMAT = 'avif';

const NAME = `localnetwork-capture-fixtures-${process.pid}`;

/** A package's version as the app installs it (pnpm-lock.yaml), found from `from`, and where it is, past pnpm's links,
 *  for finding its own dependencies from. */
const installed = (name: string, from = import.meta.url) => {
	const found = findPackageJSON(name, from);

	if (!found) throw new Error(`${name} isn't installed: run pnpm install`);

	const file = realpathSync(found);

	// SAFETY: every package.json has a version.
	return { file, spec: `${name}@${(JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version}` };
};

const enhancedImg = installed('@sveltejs/enhanced-img');

const imagetools = installed('vite-imagetools', enhancedImg.file);

const packages = [
	installed('vite'),
	installed('svelte'),
	installed('sharp'),
	enhancedImg,
	imagetools,
	installed('imagetools-core', imagetools.file)
].map(({ spec }) => spec);

const imports = findImports(join(APP, 'src')).toSorted((a, b) =>
	captureKey(a.file, a.query).localeCompare(captureKey(b.file, b.query))
);

/** An import as the container names it, with the app at /app. */
const inContainer = ({ file, query }: { file: string; query: string }) =>
	`/app/${relative(APP, file).replaceAll('\\', '/')}?${query}`;

mkdirSync(join(APP, 'node_modules/.cache'), { recursive: true });

const out = mkdtempSync(join(APP, 'node_modules/.cache/capture-fixtures-'));

// A killed `docker run` leaves its container running, so whatever ends this removes it.
process.on('exit', () => {
	try {
		execFileSync('docker', ['rm', '--force', NAME], { stdio: 'ignore' });
	} catch {
		// Already gone.
	}

	rmSync(out, { recursive: true, force: true });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(130));

writeFileSync(join(out, 'imports.json'), JSON.stringify(imports.map(inContainer)));

console.log(`Encoding ${imports.length} captures in ${IMAGE} with ${packages.join(', ')}`);

execFileSync(
	'docker',
	[
		'run',
		'--rm',
		'--name',
		NAME,
		// CI's runners' platform, also on an arm64 Mac (emulated).
		'--platform',
		'linux/amd64',
		'--volume',
		`${APP}:/app:ro`,
		'--volume',
		`${out}:/out`,
		'--volume',
		`${NPM_CACHE}:/root/.npm/_cacache`,
		IMAGE,
		'sh',
		'-c',
		'mkdir /work && cd /work && cp /app/scripts/lib/capture-encode.ts encode.mts && npm install --no-audit --no-fund --no-update-notifier --loglevel=error "$@" && node encode.mts /out',
		'sh',
		...packages
	],
	{ stdio: 'inherit' }
);

// SAFETY: scripts/lib/capture-encode.ts writes it as pictures by module id.
const pictures = JSON.parse(readFileSync(join(out, 'pictures.json'), 'utf8')) as Record<string, Picture>;

const fixtures: CaptureFixtures = {};

const keep = new Set<string>();

for (const capture of imports) {
	const encoded = pictures[inContainer(capture)];

	if (!encoded) throw new Error(`The container made no picture of ${inContainer(capture)}`);

	const { picture, ids } = fixtureOf(encoded, FORMAT);

	fixtures[captureKey(capture.file, capture.query)] = { source: sourceHash(capture.file), picture };

	for (const id of ids) keep.add(id);
}

mkdirSync(FILES, { recursive: true });

for (const name of readdirSync(FILES)) if (!keep.has(name.replace(`.${FORMAT}`, ''))) rmSync(join(FILES, name));

for (const id of keep) copyFileSync(join(out, id), join(FILES, `${id}.${FORMAT}`));

writeFileSync(MANIFEST, `${JSON.stringify(fixtures, null, '\t')}\n`);

const bytes = [...keep].reduce((sum, id) => sum + statSync(join(FILES, `${id}.${FORMAT}`)).size, 0);

console.log(`${keep.size} ${FORMAT} files, ${Math.round(bytes / 1024)} KiB, in ${relative(APP, FILES)}`);
