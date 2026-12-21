import type { Component } from 'svelte';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ListCardProps, ListFrameProps } from '#lib/og/cards/list.ts';

/** A list card drawn in the page: its words as they read (with the space between them as one), and its backdrop's drawing. */
export async function drawList(card: Component<ListFrameProps>, props: ListFrameProps) {
	const { container } = await render(card, props);

	return {
		words: (container.textContent ?? '').replaceAll(/\s+/g, ' ').trim(),
		backdrop: container.querySelector('svg[data-backdrop]')?.innerHTML ?? ''
	};
}

/**
 * What every list card does, whatever it's drawn as: it shows its title, summary and every row's name, says `empty` when
 * it has no rows, and only its backdrop moves through its loop (list.ts).
 */
export function itDrawsAListCard(card: Component<ListFrameProps>, props: ListCardProps) {
	it('shows its title, summary and every row by name', async () => {
		const { words } = await drawList(card, props);

		for (const text of [props.title, props.summary, ...props.rows.map((row) => row.name)]) {
			expect(words.toLowerCase()).toContain(text.toLowerCase());
		}

		expect(words).not.toContain(props.empty);
	});

	it('says so when it has nothing to list', async () => {
		expect((await drawList(card, { ...props, rows: [] })).words).toContain(props.empty);
	});

	it('moves only its backdrop partway through its loop', async () => {
		const [start, partway] = [await drawList(card, props), await drawList(card, { ...props, frame: 18 })];

		expect(partway.words).toBe(start.words);
		expect(partway.backdrop).not.toBe(start.backdrop);
		expect(start.backdrop).toContain('<path');
	});
}
