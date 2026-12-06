import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { ink } from '../og/style.ts';

/**
 * Two places can't load the theme and repeat its Dark values instead: the error page SvelteKit sends before the app
 * loads, and the link-preview cards Satori draws from inline styles. Both have to follow packages/tokens/theme.css.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const theme = read('../../../../../packages/tokens/theme.css');

const block = theme.slice(theme.indexOf('@theme {'), theme.indexOf('}', theme.indexOf('@theme {')));

const dark = Object.fromEntries(
	[...block.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/g)].map(([, name, hex]) => [name, hex])
);

test("the link-preview cards' ink is the theme's Dark palette", () => {
	expect(ink).toEqual({
		canvas: dark.bg,
		raised: dark.raised,
		well: dark.well,
		line: dark.line,
		lineStrong: dark['line-strong'],
		fg: dark.fg,
		fgSoft: dark['fg-soft'],
		fgMuted: dark.muted,
		fgSubtle: dark['fg-subtle']
	});
});

test('the error page uses only colours from the Dark palette', () => {
	const used = new Set(read('../../error.html').match(/#[0-9a-f]{6}\b/g));

	expect(used.size).toBeGreaterThan(0);
	expect([...used].filter((hex) => !Object.values(dark).includes(hex))).toEqual([]);
});
