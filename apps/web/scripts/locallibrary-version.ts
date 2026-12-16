/**
 * Writes the version /tools/locallibrary shows, locallibrary's own from `cargo metadata`. It's part of cutting a
 * release ("Releasing" in apps/locallibrary/CONTRIBUTING.md), so the page never asks GitHub. A prerelease leaves it
 * alone, since the page's installers fetch the latest release, which a prerelease never is.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { z } from 'zod';

const packages = z.object({ packages: z.array(z.object({ name: z.string(), version: z.string() })) });

/** Writes locallibrary's version from `cargo metadata`'s JSON to `target`, unless it's a prerelease, and says which. */
export function writeShownVersion(metadata: string, target: URL | string): string {
	const version = packages.parse(JSON.parse(metadata)).packages.find((pkg) => pkg.name === 'locallibrary')?.version;

	if (!version) throw new Error('cargo metadata lists no locallibrary package');

	if (version.includes('-'))
		return `locallibrary ${version} is a prerelease: /tools/locallibrary keeps the version it shows`;

	writeFileSync(target, `${JSON.stringify({ version }, null, '\t')}\n`);

	return `/tools/locallibrary shows locallibrary ${version}`;
}

if (import.meta.main) {
	const metadata = execFileSync('cargo', ['metadata', '--no-deps', '--format-version', '1', '--locked'], {
		cwd: new URL('../../../', import.meta.url),
		encoding: 'utf8'
	});

	console.log(writeShownVersion(metadata, new URL('../src/lib/tools/locallibrary/version.json', import.meta.url)));
}
