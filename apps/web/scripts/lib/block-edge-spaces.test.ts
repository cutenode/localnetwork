import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blockEdgeSpaces, blockEdgeSpacesIn } from './block-edge-spaces.ts';

const fix = "move it outside the block or write {' '}";

describe('blockEdgeSpacesIn', () => {
	// Each case is markup Svelte renders run together, and the line:column of the space it drops.
	it.each([
		[
			'a space at the start of an {#if} after a value',
			`{@render act()}{#if by} by <Handle account={by} />{/if}`,
			'1:24',
			'at the start of {#if}'
		],
		[
			'a space at the end of an {#if} before a value',
			`{#each acts as act, i}{#if i > 0}, {/if}{act.name}{/each}`,
			'1:35',
			'at the end of {#if}'
		],
		[
			'a line break inside the block, when nothing outside it gives a space',
			`Neon Tide{#if by}\n\tby {by}{/if}`,
			'1:18',
			'at the start of {#if}'
		],
		[
			'a space before a component in a line of text',
			`{track.title}{#if mbid} <MusicBrainzLink {mbid} />{/if}`,
			'1:24',
			'at the start of {#if}'
		],
		['an {:else} branch', `<p>{name}{#if a}{a}{:else} unknown{/if}</p>`, '1:27', 'at the start of {#if}'],
		[
			'an {:else if} branch, against its outer neighbour',
			`<p>Sound{#if a}{a}{:else if b} {b}{/if}</p>`,
			'1:31',
			'at the start of {#if}'
		],
		[
			'the end of an {#each}',
			`<p>{#each tags as tag}<span>{tag}</span>, {/each}more</p>`,
			'1:42',
			'at the end of {#each}'
		],
		['between {#each} items', `<p>{#each tags as tag}{tag} {/each}</p>`, '1:28', 'between {#each} items'],
		[
			'between {#each} items, from the start of the body',
			`<p>{#each tags as tag} {tag}{/each}</p>`,
			'1:23',
			'between {#each} items'
		],
		[
			"an {#each} block's {:else}",
			`<p>Tags:{#each tags as tag}<span>{tag}</span>{:else} none{/each}</p>`,
			'1:53',
			'at the start of {#each}'
		],
		[
			'text with a comment between it and the block',
			`<p>by<!-- x -->{#if a} {a}{/if}</p>`,
			'1:23',
			'at the start of {#if}'
		],
		['a {#key} block', `<p>Now{#key n} {n}{/key}</p>`, '1:15', 'at the start of {#key}'],
		['an {#await} branch', `<p>Loaded{#await p then n} {n}{/await}</p>`, '1:27', 'at the start of {#await}'],
		[
			'whitespace around a comment and an {@const}',
			`<p>by{#if a} <!-- why -->{@const n = a} {n}{/if}</p>`,
			'1:13',
			'at the start of {#if}'
		],
		['a block inside a snippet', `{#snippet s()}<p>by{#if a} {a}{/if}</p>{/snippet}`, '1:27', 'at the start of {#if}']
	])('flags %s', (_, source, at, where) => {
		expect(blockEdgeSpacesIn(source)).toEqual([
			`${at}: Svelte drops this space ${where}, so the text around it runs together; ${fix}`
		]);
	});

	it.each([
		['an explicit space', `{@render act()}{#if by}{' '}by <Handle account={by} />{/if}`],
		['the space outside the block', `{#each acts as act, i}{#if i > 0}, {/if} {act.name}{/each}`],
		['a line break outside the block', `Neon Tide\n{#if by}by {by}{/if}`],
		['text that starts its own line', `<p>{name}</p>{#if a} {a}{/if}`],
		['blocks on their own lines', `<div>\n\t<Header />\n\t{#if a}\n\t\t<Card {a} />\n\t{/if}\n</div>`],
		['components one after another in an {#each}', `{#each acts as act}\n\t<ActCard {act} />\n{/each}`],
		['two inline elements with no text between them', `<span>{title}</span>{#if artist} <span>{artist}</span>{/if}`],
		['a non-breaking space, which Svelte keeps', `<p>Sound{#if a}\u00a0by {a}{/if}</p>`],
		['a block holding only whitespace', `<p>a{#if b} {/if}c</p>`],
		['items that run together with no space to lose', `<p>{#each digits as digit}{digit}{/each}</p>`]
	])('passes %s', (_, source) => {
		expect(blockEdgeSpacesIn(source)).toEqual([]);
	});
});

describe('blockEdgeSpaces', () => {
	let root: string;

	const write = (path: string, text: string) => {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	};

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'block-edge-spaces-'));
	});

	afterEach(() => rmSync(root, { recursive: true }));

	it('names each component under src with the line of each lost space', () => {
		write(
			'src/lib/ActLine.svelte',
			`<script lang="ts">\n\tlet { by }: { by?: string } = $props();\n</script>\n\n<p>Neon Tide{#if by} by {by}{/if}</p>\n`
		);
		write('src/routes/+page.svelte', `<p>{#each names as name, i}{#if i}, {/if}{name}{/each}</p>\n`);
		write('src/lib/Fine.svelte', `<p>Neon Tide{#if by}{' '}by {by}{/if}</p>\n`);
		write('src/lib/notes.md', `Neon Tide{#if by} by{/if}`);
		write('src/lib/__screenshots__/Fine.stories.svelte/Shot-1.png', '');

		expect(blockEdgeSpaces(root)).toEqual([
			`src/lib/ActLine.svelte:5:21: Svelte drops this space at the start of {#if}, so the text around it runs together; ${fix}`,
			`src/routes/+page.svelte:1:36: Svelte drops this space at the end of {#if}, so the text around it runs together; ${fix}`
		]);
	});
});
