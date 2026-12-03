// Stand-ins for the tools the verify scripts need, and small repositories to run them in, for their
// tests.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'verify-tools-'));

const start = process.cwd();

afterEach(() => process.chdir(start));

afterAll(() => rmSync(root, { recursive: true, force: true }));

// One stand-in that prints the `.out` file beside the name it was started as, and succeeds. Each PATH
// links its tools to it: macOS scans a new executable the first time it runs, for most of a second,
// and a link to one it has scanned starts at once.
const fake = join(root, 'fake');

writeFileSync(fake, '#!/bin/sh\n/bin/cat "$0.out"\n');

chmodSync(fake, 0o755);

/** A PATH with only stand-ins on it, each printing its line. */
export const path = (tools: Record<string, string>) => {
	const bin = mkdtempSync(join(root, 'bin-'));

	for (const [name, output] of Object.entries(tools)) {
		symlinkSync(fake, join(bin, name));
		writeFileSync(join(bin, `${name}.out`), output);
	}

	return { PATH: bin };
};

export const git = (cwd: string, args: string[], input?: string) =>
	execFileSync('git', args, { cwd, input, encoding: 'utf8' });

// ci.yml's changes job, with each filter the verify scripts use: the website's selects apps/web.
const FILTERS = [
	'localtoolbox',
	'atstore',
	'repo_checks',
	'locallibrary',
	'locallibrary_readmes',
	'locallibrary_md',
	'locallibrary_dist',
	'npm_advisories'
];

const CI = `jobs:
  changes:
    steps:
      - id: filter
        with:
          filters: |
            web:
              - 'apps/web/**'
${FILTERS.map((filter) => `            ${filter}:\n              - '${filter}/**'\n`).join('')}`;

// Each set of files' repository, made once and copied for every test that asks for it: making one
// takes three git processes, and on a busy Mac each is slow to start.
const made = new Map<string, string>();

/**
 * A repository with one commit of `files` and ci.yml, as the working directory until the test ends,
 * so a run snapshots it rather than this whole repository. fast-import writes the commit as the
 * stream says, with no identity or signing of the machine's own.
 */
export const repo = (files: Record<string, string> = {}) => {
	const all = { '.github/workflows/ci.yml': CI, ...files };
	const key = JSON.stringify(all);
	const template = made.get(key) ?? mkdtempSync(join(root, 'template-'));

	if (!made.has(key)) {
		const blobs = Object.entries(all).map(
			([file, text]) => `M 644 inline ${file}\ndata ${Buffer.byteLength(text)}\n${text}\n`
		);

		git(template, ['init', '-q', '-b', 'main']);
		git(
			template,
			['fast-import', '--quiet'],
			`commit refs/heads/main\ncommitter t <t@t> 0 +0000\ndata 0\n${blobs.join('')}\n`
		);
		git(template, ['reset', '-q', '--hard']);
		made.set(key, template);
	}

	const dir = mkdtempSync(join(root, 'repo-'));
	cpSync(template, dir, { recursive: true });
	process.chdir(dir);

	return dir;
};

/**
 * This repository's own `paths`, for a repository whose run reads them: CI's pins and filters. They're
 * read from where the tests started, the root, as the code under test reads them from the working
 * directory.
 */
export const copied = (...paths: string[]): Record<string, string> =>
	Object.fromEntries(paths.map((file) => [file, readFileSync(join(start, file), 'utf8')]));
