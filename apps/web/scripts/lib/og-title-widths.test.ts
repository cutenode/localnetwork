import { expect, it } from 'vitest';
import widths from '../../src/lib/og/title-widths.json' with { type: 'json' };
import { titleWidths } from './og-title-widths.ts';

it('keeps the title widths the cards fit titles with in step with the fonts they draw with', async () => {
	// Run `pnpm -C apps/web og:widths` when this fails after a font changes.
	expect(await titleWidths()).toEqual(widths);
});
