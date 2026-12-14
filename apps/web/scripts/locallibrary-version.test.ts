import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeShownVersion } from './locallibrary-version.ts';

let dir: string;

let target: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'locallibrary-version-'));
	target = join(dir, 'version.json');
	writeFileSync(target, '{\n\t"version": "0.1.0"\n}\n');
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

// `cargo metadata --no-deps`'s JSON, with the fields the script doesn't read left in.
const metadata = (...packages: [name: string, version: string][]) =>
	JSON.stringify({
		packages: packages.map(([name, version]) => ({ name, version, id: `path+file:///repo#${name}@${version}` })),
		workspace_root: '/repo'
	});

describe('writeShownVersion', () => {
	it("writes locallibrary's version for the page to show", () => {
		const said = writeShownVersion(metadata(['locallibrary-core', '0.4.0'], ['locallibrary', '0.2.0']), target);

		expect(readFileSync(target, 'utf8')).toBe('{\n\t"version": "0.2.0"\n}\n');
		expect(said).toBe('/tools/locallibrary shows locallibrary 0.2.0');
	});

	it('leaves the version shown alone for a prerelease', () => {
		const said = writeShownVersion(metadata(['locallibrary', '0.2.0-rc.1']), target);

		expect(readFileSync(target, 'utf8')).toBe('{\n\t"version": "0.1.0"\n}\n');
		expect(said).toBe('locallibrary 0.2.0-rc.1 is a prerelease: /tools/locallibrary keeps the version it shows');
	});

	it('refuses metadata with no locallibrary package, writing nothing', () => {
		expect(() => writeShownVersion(metadata(['locallibrary-core', '0.4.0']), target)).toThrow(
			'cargo metadata lists no locallibrary package'
		);
		expect(readFileSync(target, 'utf8')).toBe('{\n\t"version": "0.1.0"\n}\n');
	});
});
