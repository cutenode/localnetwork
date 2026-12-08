import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Cast from './Cast.svelte';
import { capture } from './captures.ts';

it('swaps one recording for another in a single player', async () => {
	const shown = await render(Cast, { cast: capture('beat/two-bars', 'dark').bytes });
	const players = () => shown.container.querySelectorAll('.ap-player');

	await expect.poll(() => players().length).toBe(1);
	await shown.rerender({ cast: capture('beat/two-bars', 'light').bytes });

	await expect.poll(() => players().length).toBe(1);
});

// A story draws from what its file loaded, so its test never waits on the dev server for a capture.
it("has a capture's bytes as soon as it's asked for", () => {
	expect(capture('keys/refused-wide', 'dark').bytes).toContain('? always opens the help');
});
