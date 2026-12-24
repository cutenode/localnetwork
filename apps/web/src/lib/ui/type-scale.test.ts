import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = join(import.meta.dirname, '../..');

// Paraglide's compiled runtime and messages (src/lib/paraglide, git-ignored) are its code, not ours.
const PARAGLIDE = join(src, 'lib/paraglide');

// The site's files and the design system's (packages/ui).
const files = [src, join(src, '../../../packages/ui/src')]
	.flatMap((dir) =>
		readdirSync(dir, { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile() && /\.(svelte|ts)$/.test(entry.name))
			.map((entry) => join(entry.parentPath, entry.name))
	)
	.filter((file) => !file.startsWith(PARAGLIDE) && file !== import.meta.filename);

describe('the type scale', () => {
	// Every text size and colour is a token from packages/tokens/theme.css, so a new size gets a step there instead.
	it('should leave no arbitrary text values in the app or the design system', () => {
		// Act
		const offenders = files.filter((file) => readFileSync(file, 'utf8').includes('text-['));

		// Assert
		expect(files.length).toBeGreaterThan(100);
		expect(offenders.map((file) => relative(src, file))).toEqual([]);
	});
});
