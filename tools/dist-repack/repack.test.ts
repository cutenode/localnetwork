import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { repack } from './repack.ts';

const zip = 'locallibrary-x86_64-pc-windows-msvc.zip';

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

let dir: string;

let dist: string;

let signed: string;

let manifest: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'dist-repack-'));
	dist = join(dir, 'distrib');
	signed = join(dir, 'signed');
	manifest = join(dist, 'x86_64-pc-windows-msvc-dist-manifest.json');
	mkdirSync(dist);
	mkdirSync(signed);
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

// A flat archive of `files`, as dist makes Windows', its checksum file, and a manifest listing it
// with `assets` beside a Linux archive with an executable of the same name.
const build = (files: Record<string, string>, assets = [{ kind: 'executable', path: 'locallibrary.exe' }]) => {
	const unpacked = join(dir, 'unpacked');
	mkdirSync(unpacked);

	for (const [name, contents] of Object.entries(files)) writeFileSync(join(unpacked, name), contents);
	execFileSync('zip', ['-q', '-X', join(dist, zip), ...Object.keys(files)], { cwd: unpacked });

	const hash = sha256(readFileSync(join(dist, zip)));
	writeFileSync(join(dist, `${zip}.sha256`), `${hash} *${zip}\n\n`);
	writeFileSync(
		manifest,
		JSON.stringify({
			artifacts: {
				[zip]: {
					name: zip,
					kind: 'executable-zip',
					target_triples: ['x86_64-pc-windows-msvc'],
					assets: [{ kind: 'readme', path: 'README.md' }, ...assets],
					checksum: `${zip}.sha256`,
					checksums: { sha256: hash }
				},
				'locallibrary-x86_64-unknown-linux-gnu.tar.xz': {
					name: 'locallibrary-x86_64-unknown-linux-gnu.tar.xz',
					kind: 'executable-zip',
					target_triples: ['x86_64-unknown-linux-gnu'],
					assets: [{ kind: 'executable', path: 'locallibrary' }]
				}
			}
		})
	);

	return hash;
};

const entry = (name: string) => execFileSync('unzip', ['-p', join(dist, zip), name], { encoding: 'utf8' });

describe('repack', () => {
	it('puts the signed binary in the archive, leaves the rest, and rehashes it', () => {
		const unsigned = build({ 'README.md': 'readme', 'locallibrary.exe': 'unsigned' });
		writeFileSync(join(signed, 'locallibrary.exe'), 'signed');

		const rehashed = repack(manifest, signed);
		const repacked = sha256(readFileSync(join(dist, zip)));

		expect(rehashed).toEqual([{ name: zip, from: unsigned, to: repacked }]);
		expect(entry('locallibrary.exe')).toBe('signed');
		expect(entry('README.md')).toBe('readme');
		expect(readFileSync(join(dist, `${zip}.sha256`), 'utf8')).toBe(`${repacked} *${zip}\n\n`);
	});

	it('fails without the signed binary', () => {
		build({ 'locallibrary.exe': 'unsigned' });

		expect(() => repack(manifest, signed)).toThrow(`No signed locallibrary.exe for ${zip} in ${signed}`);
	});

	// unzip reads an entry's name as a pattern, so this one reads back two entries.
	it('fails when the archive doesn’t read back the signed binary', () => {
		build({ 'locallibrary.exe': 'unsigned', 'locallibrary-old.exe': 'old' }, [
			{ kind: 'executable', path: 'locallibrary*.exe' }
		]);
		writeFileSync(join(signed, 'locallibrary*.exe'), 'signed');

		expect(() => repack(manifest, signed)).toThrow(`${zip} doesn't hold the signed locallibrary*.exe`);
	});

	it.each([
		['no artifacts', {}],
		['an archive with no targets or assets', { artifacts: { [zip]: { name: zip, kind: 'executable-zip' } } }],
		[
			'a Windows archive with no assets',
			{ artifacts: { [zip]: { name: zip, kind: 'executable-zip', target_triples: ['x86_64-pc-windows-msvc'] } } }
		]
	])('fails on a manifest with %s', (_, contents) => {
		writeFileSync(manifest, JSON.stringify(contents));

		expect(() => repack(manifest, signed)).toThrow(`${manifest} lists no Windows archive with an executable`);
	});
});

describe('cli.ts', () => {
	const cli = (...args: string[]) =>
		spawnSync(process.execPath, [join(import.meta.dirname, 'cli.ts'), ...args], { encoding: 'utf8' });

	it('prints the signing settings for $GITHUB_OUTPUT', () => {
		expect(cli('settings', 'dist-workspace.toml')).toMatchObject({
			status: 0,
			stdout:
				'endpoint=https://eus.codesigning.azure.net/\naccount-name=localnetwork\ncertificate-profile-name=locallibrary\n'
		});
	});

	it('repacks and prints what it rehashed', () => {
		const unsigned = build({ 'locallibrary.exe': 'unsigned' });
		writeFileSync(join(signed, 'locallibrary.exe'), 'signed');

		const { status, stdout } = cli('repack', manifest, signed);

		expect(status).toBe(0);
		expect(stdout).toBe(`${zip}: ${unsigned} -> ${sha256(readFileSync(join(dist, zip)))}\n`);
	});

	it.each([[[]], [['settings']], [['repack', 'manifest.json']]])('fails on %j', (args) => {
		const { status, stderr } = cli(...args);

		expect(status).toBe(1);
		expect(stderr).toContain('Usage: node tools/dist-repack/cli.ts');
	});
});
