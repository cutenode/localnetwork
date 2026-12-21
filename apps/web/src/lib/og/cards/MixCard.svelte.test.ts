import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { avatar, waveform } from './fixtures.ts';
import MixCard, { mixLine } from './MixCard.svelte';

const mix = {
	title: 'Late Room',
	performer: 'Neon Tide',
	line: mixLine(3723, 31),
	cover: avatar,
	tracks: 31,
	waveform
};

const pictures = (container: HTMLElement) =>
	[...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));

it('shows its cover, title, performer, how long it runs and its waveform', async () => {
	const screen = await render(MixCard, mix);

	await expect.element(screen.getByText('Late Room')).toBeVisible();
	await expect.element(screen.getByText('Neon Tide')).toBeVisible();
	await expect.element(screen.getByText('1:02:03 · 31 tracks')).toBeVisible();
	expect(pictures(screen.container)).toContain(avatar);
	expect(screen.container.querySelector('svg[viewBox="0 0 528 100"]')).not.toBeNull();
});

it("shows the performer's initials without a cover, and one track", async () => {
	const screen = await render(MixCard, { ...mix, cover: null, line: mixLine(600, 1), tracks: 1 });

	await expect.element(screen.getByText('NT', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('10:00 · 1 track')).toBeVisible();
});

it("sets the line on the playing track's color in a clip's frame", async () => {
	const screen = await render(MixCard, { ...mix, swatch: { background: '#3987e5', ink: '#07080d' } });

	await expect.element(screen.getByText(mix.line)).toHaveStyle({ backgroundColor: 'rgb(57, 135, 229)' });
});
