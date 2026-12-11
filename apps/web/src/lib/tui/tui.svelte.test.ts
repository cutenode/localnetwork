import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Cast from './Cast.svelte';
import Terminal from './Terminal.svelte';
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

it('falls back to drawing in the page when WebGL loses its context', async () => {
	const shown = await render(Terminal, capture('header/library-narrow', 'dark'));
	// Once it has drawn, its screen's text is in the page.
	await expect.element(shown.locator.getByText(/Library/)).toBeInTheDocument();
	const canvas = shown.container.querySelector<HTMLCanvasElement>('.xterm-screen canvas:not(.xterm-link-layer)')!;
	const lost = new Promise((resolve) => canvas.addEventListener('webglcontextlost', resolve, { once: true }));

	// The addon waits 3 s for the context to come back before it gives up on it.
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
	await lost;
	vi.advanceTimersByTime(3000);
	vi.useRealTimers();

	await expect.poll(() => shown.container.querySelector('.xterm-rows')?.textContent).toContain('1 Library');
});
