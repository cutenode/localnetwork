import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rehash } from './rehash.ts';

const zip = 'locallibrary-x86_64-pc-windows-msvc.zip';

const sha256 = (data: string) => createHash('sha256').update(data).digest('hex');

let dir: string;

let manifest: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'dist-rehash-'));
	manifest = join(dir, 'x86_64-pc-windows-msvc-dist-manifest.json');
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

// The archive and its checksum file as dist wrote them for `built`, the manifest's entries for both
// (the checksum file is an artifact with no checksums of its own), and the archive's contents now.
const write = (
	built: string,
	now: string,
	artifact: { name?: string; checksum?: string; checksums?: Record<string, string> } = {}
) => {
	writeFileSync(join(dir, zip), now);
	writeFileSync(join(dir, `${zip}.sha256`), `${sha256(built)} *${zip}\n\n`);
	writeFileSync(
		manifest,
		JSON.stringify({
			dist_version: '0.33.0',
			artifacts: {
				[zip]: {
					name: zip,
					kind: 'executable-zip',
					checksum: `${zip}.sha256`,
					checksums: { sha256: sha256(built) },
					...artifact
				},
				[`${zip}.sha256`]: { name: `${zip}.sha256`, kind: 'checksum' }
			}
		})
	);
};

const read = () => JSON.parse(readFileSync(manifest, 'utf8'));

describe('rehash', () => {
	it('writes a signed archive’s new hash in its checksum file, in dist’s format, and the manifest', () => {
		write('unsigned', 'signed');

		expect(rehash(manifest)).toEqual([{ name: zip, from: sha256('unsigned'), to: sha256('signed') }]);
		expect(readFileSync(join(dir, `${zip}.sha256`), 'utf8')).toBe(`${sha256('signed')} *${zip}\n\n`);
		expect(read().artifacts[zip].checksums).toEqual({ sha256: sha256('signed') });
		expect(read().dist_version).toBe('0.33.0');
	});

	it('leaves an archive that hashes the same alone', () => {
		write('signed', 'signed');

		expect(rehash(manifest)).toEqual([]);
		expect(readFileSync(join(dir, `${zip}.sha256`), 'utf8')).toBe(`${sha256('signed')} *${zip}\n\n`);
		expect(read().artifacts[zip].checksums).toEqual({ sha256: sha256('signed') });
	});

	it('takes a manifest with no artifacts', () => {
		writeFileSync(manifest, '{}');

		expect(rehash(manifest)).toEqual([]);
	});

	it('fails on an artifact with checksums but no name', () => {
		write('unsigned', 'signed', { name: undefined });

		expect(() => rehash(manifest)).toThrow('an artifact with checksums has no name or checksum file');
	});

	it('fails on an artifact with checksums but no checksum file', () => {
		write('unsigned', 'signed', { checksum: undefined });

		expect(() => rehash(manifest)).toThrow('an artifact with checksums has no name or checksum file');
	});

	it('fails on a kind of hash other than sha256', () => {
		write('unsigned', 'signed', { checksums: { sha512: 'abc' } });

		expect(() => rehash(manifest)).toThrow(`${zip}: dist hashed it with sha512, and this only knows sha256`);
	});

	it('fails when the checksum file doesn’t hold the manifest’s hash', () => {
		write('unsigned', 'signed');
		writeFileSync(join(dir, `${zip}.sha256`), `${sha256('other')} *${zip}\n\n`);

		expect(() => rehash(manifest)).toThrow(`${zip}.sha256 doesn't hold ${zip}'s hash from the manifest`);
	});
});
