import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type AST, parse } from 'svelte/compiler';

type Node = AST.Fragment['nodes'][number];

/**
 * What sits on one side of a block edge, for whether losing the space there joins two things in a
 * line: `text` is words or a value, `inline` an element or component that can sit in a line of text.
 */
type Side = 'text' | 'inline' | undefined;

/** A block's inner edge: where the whitespace Svelte drops there starts, and what it sat next to inside. */
type Edge = { dropped: number | undefined; side: Side };

// Nodes Svelte hoists out of a fragment or that render nothing, so they never sit at an edge.
const hoisted = new Set([
	'Comment',
	'ConstTag',
	'DebugTag',
	'SnippetBlock',
	'SvelteBody',
	'SvelteDocument',
	'SvelteHead',
	'SvelteWindow',
	'TitleElement'
]);

// Elements that sit in a line of text, where a lost space shows. Block elements start their own line.
const inlineElements = new Set([
	'a',
	'abbr',
	'b',
	'bdi',
	'bdo',
	'button',
	'cite',
	'code',
	'data',
	'dfn',
	'em',
	'i',
	'img',
	'input',
	'kbd',
	'label',
	'mark',
	'q',
	's',
	'samp',
	'small',
	'span',
	'strong',
	'sub',
	'sup',
	'svg',
	'time',
	'u',
	'var'
]);

// The blocks whose inner edges Svelte trims, by how a message names them.
const blockNames = new Map([
	['IfBlock', '{#if}'],
	['EachBlock', '{#each}'],
	['KeyBlock', '{#key}'],
	['AwaitBlock', '{#await}']
]);

// The whitespace Svelte trims (svelte/src/compiler/phases/patterns.js), which leaves &nbsp; alone.
const leadingSpace = /^[ \t\r\n]+/;

const trailingSpace = /[ \t\r\n]+$/;

const isWhitespace = (text: string) => /^[ \t\r\n]*$/.test(text);

function side(node: Node): Side {
	switch (node.type) {
		case 'ExpressionTag':
		case 'HtmlTag':
			return 'text';
		case 'Component':
		case 'RenderTag':
		case 'SvelteComponent':
		case 'SvelteElement':
		case 'SvelteSelf':
			return 'inline';
		case 'RegularElement':
			return inlineElements.has(node.name) ? 'inline' : undefined;
		default:
			return undefined;
	}
}

/** Whether losing the whitespace between two sides runs them together in the rendered line. */
const joins = (before: Side, after: Side) =>
	before !== undefined && after !== undefined && (before === 'text' || after === 'text');

/**
 * A fragment's first (or last) edge as Svelte renders it: it drops the whitespace-only text there
 * and trims the first text with words, whatever the whitespace holds, newlines included.
 */
function edge(nodes: Node[], at: 'start' | 'end'): Edge {
	const regular = nodes.filter((node) => !hoisted.has(node.type));
	let dropped: number | undefined;

	for (const node of at === 'start' ? regular : regular.toReversed()) {
		if (node.type !== 'Text') return { dropped, side: side(node) };

		if (isWhitespace(node.raw)) {
			dropped ??= node.start;
			continue;
		}

		if (at === 'start' && leadingSpace.test(node.raw)) dropped ??= node.start;

		if (at === 'end' && trailingSpace.test(node.raw))
			dropped ??= node.start + node.raw.replace(trailingSpace, '').length;

		return { dropped, side: 'text' };
	}

	return { dropped, side: undefined };
}

/**
 * What a block's sibling on one side shows at its edge. Whitespace there survives (Svelte keeps one
 * space between a text and a block), so a block after `by ` or a line break is fine.
 */
function neighbour(siblings: Node[], index: number, step: -1 | 1): Side {
	for (let i = index + step; i >= 0 && i < siblings.length; i += step) {
		const node = siblings[i];

		if (hoisted.has(node.type)) continue;

		if (node.type !== 'Text') return side(node);

		return (step === -1 ? trailingSpace : leadingSpace).test(node.raw) ? undefined : 'text';
	}

	return undefined;
}

/** A node's fragments: a block's branches, an element's or a component's children, a snippet's body. */
function fragments(node: Node): AST.Fragment[] {
	switch (node.type) {
		case 'IfBlock':
			return node.alternate ? [node.consequent, node.alternate] : [node.consequent];
		case 'EachBlock':
			return node.fallback ? [node.body, node.fallback] : [node.body];
		case 'AwaitBlock':
			return [node.pending, node.then, node.catch].filter((branch) => branch !== null);
		case 'SnippetBlock':
			return [node.body];
		default:
			return 'fragment' in node ? [node.fragment] : [];
	}
}

/**
 * Each place in one component's markup where Svelte drops a space at a block's inner edge that
 * stood between two things in a line, so they render run together ("Neon Tideby", "a,b"), as
 * `line:column` of the lost whitespace and what to do about it.
 */
export function blockEdgeSpacesIn(source: string): string[] {
	const problems: string[] = [];
	const reported = new Set<number>();

	const report = (offset: number, where: string) => {
		if (reported.has(offset)) return;
		reported.add(offset);
		const before = source.slice(0, offset);
		const line = before.split('\n').length;
		const column = offset - before.lastIndexOf('\n');
		problems.push(
			`${line}:${column}: Svelte drops this space ${where}, so the text around it runs together; move it outside the block or write {' '}`
		);
	};

	const walk = (nodes: Node[], outside?: { before: Side; after: Side }) => {
		for (const [index, node] of nodes.entries()) {
			const name = blockNames.get(node.type);

			if (name === undefined) {
				for (const fragment of fragments(node)) walk(fragment.nodes);
				continue;
			}

			// An {:else if} is a block alone in its parent's {:else}: its neighbours are the parent's.
			const around =
				node.type === 'IfBlock' && node.elseif && outside
					? outside
					: {
							before: neighbour(nodes, index, -1),
							after: neighbour(nodes, index, 1)
						};

			for (const branch of fragments(node)) {
				const start = edge(branch.nodes, 'start');
				const end = edge(branch.nodes, 'end');

				if (start.dropped !== undefined && joins(around.before, start.side))
					report(start.dropped, `at the start of ${name}`);

				if (end.dropped !== undefined && joins(end.side, around.after)) report(end.dropped, `at the end of ${name}`);
				// One {#each} item ends where the next begins.
				const isEachBody = node.type === 'EachBlock' && branch === node.body;

				if (isEachBody && joins(end.side, start.side)) {
					const dropped = end.dropped ?? start.dropped;

					if (dropped !== undefined) report(dropped, `between ${name} items`);
				}

				walk(branch.nodes, around);
			}
		}
	};

	walk(parse(source, { modern: true }).fragment.nodes);

	return problems;
}

/**
 * Each block edge in the components under `root`'s src (an app's folder) where Svelte drops a space
 * that stood between two things in a line, as `path:line:column: why` with the path relative to root.
 */
export function blockEdgeSpaces(root: string): string[] {
	const src = join(root, 'src');

	// Files only: Vitest keeps a story's screenshots in a folder named after it, such as Beat.stories.svelte/.
	return readdirSync(src, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith('.svelte'))
		.map((entry) => relative(src, join(entry.parentPath, entry.name)).split('\\').join('/'))
		.toSorted()
		.flatMap((file) =>
			blockEdgeSpacesIn(readFileSync(join(root, 'src', file), 'utf8')).map((problem) => `src/${file}:${problem}`)
		);
}
