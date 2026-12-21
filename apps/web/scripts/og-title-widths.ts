/**
 * Writes src/lib/og/title-widths.json, the title face's character widths that the cards size titles with (og/fit.ts),
 * from the font files the server draws with. `pnpm og:widths` runs it after a font changes, which
 * scripts/lib/og-title-widths.test.ts fails on until then.
 */
import { writeFileSync } from 'node:fs';
import { titleWidths } from './lib/og-title-widths.ts';

writeFileSync(new URL('../src/lib/og/title-widths.json', import.meta.url), `${JSON.stringify(await titleWidths())}\n`);
