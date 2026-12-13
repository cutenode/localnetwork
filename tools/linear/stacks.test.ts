import { describe, expect, it } from 'vitest';
import { recordedPulls } from './fakes.ts';
import { repoLabels } from './labels.ts';
import { type Pull, areasOf, stacksOf, stacksTable } from './stacks.ts';

const open = recordedPulls().repository.pullRequests.nodes;

const labels = repoLabels();

const pull = (number: number, base: string, head: string, extra: Partial<Pull> = {}): Pull => ({
	number,
	title: `PR ${number}`,
	url: `https://github.com/cutenode/localnetwork/pull/${number}`,
	isDraft: false,
	body: null,
	baseRefName: base,
	headRefName: head,
	reviewDecision: null,
	headRepository: { nameWithOwner: 'cutenode/localnetwork' },
	author: { login: 'botandbang' },
	labels: { nodes: [] },
	files: { nodes: [] },
	...extra
});

describe('stacksOf', () => {
	it('finds the open stacks on 2026-12-09, root first, and leaves out lone pull requests', () => {
		const stacks = stacksOf(open);

		expect(stacks.map((stack) => [stack[0].number, stack.at(-1)?.number, stack.length])).toEqual([
			[843, 912, 30],
			[884, 899, 16]
		]);
		expect(stacks.flat().some(({ number }) => number === 948)).toBe(false);
	});

	it('orders a branching stack by depth, then number', () => {
		const stack = stacksOf([pull(2, 'b', 'c'), pull(4, 'a', 'b'), pull(3, 'a', 'd'), pull(1, 'main', 'a')]);

		expect(stack.map((layers) => layers.map(({ number }) => number))).toEqual([[1, 3, 4, 2]]);
	});

	it('stops at pull requests based on each other, which make no stack', () => {
		expect(stacksOf([pull(1, 'b', 'a'), pull(2, 'a', 'b')])).toEqual([]);

		const loopWithTail = stacksOf([pull(1, 'c', 'b'), pull(2, 'b', 'c'), pull(3, 'b', 'd')]);

		expect(loopWithTail.map((stack) => stack.map(({ number }) => number))).toEqual([[1, 3]]);
	});

	it("stacks nothing on a fork's branch, even one named like ours, or on the default branch", () => {
		const fork = { headRepository: { nameWithOwner: 'someone/localnetwork' } };

		const stacks = stacksOf([
			pull(1, 'main', 'a'),
			pull(2, 'main', 'a', fork),
			pull(3, 'a', 'b'),
			pull(4, 'b', 'x', fork),
			pull(5, 'release', 'main'),
			pull(6, 'main', 'c', { headRepository: null }),
			pull(7, 'c', 'd')
		]);

		expect(stacks.map((stack) => stack.map(({ number }) => number))).toEqual([[1, 3, 4]]);
	});
});

describe('areasOf', () => {
	it('counts area labels only, and shared look from the files a layer changes', () => {
		const stack = [
			pull(1, 'main', 'a', { labels: { nodes: [{ name: 'web: ui' }, { name: 'needs decision' }] } }),
			pull(2, 'a', 'b', { files: { nodes: [{ path: 'packages/tokens/theme.css' }] } })
		];

		expect(areasOf(stack, labels)).toEqual(['shared look', 'web: ui']);
	});

	it('leaves shared look out for stories, tests and saved screenshots, and for files elsewhere', () => {
		const files = [
			'apps/web/src/lib/ui/Button.stories.svelte',
			'apps/web/src/lib/ui/contrast.test.ts',
			'apps/web/src/lib/ui/__screenshots__/Button.png',
			'apps/web/src/routes/+page.svelte'
		];

		const stack = [pull(1, 'main', 'a'), pull(2, 'a', 'b', { files: { nodes: files.map((path) => ({ path })) } })];

		expect(areasOf(stack, labels)).toEqual([]);
	});

	it('takes shared look from the label too', () => {
		const stack = [pull(1, 'main', 'a', { labels: { nodes: [{ name: 'shared look' }] } }), pull(2, 'a', 'b')];

		expect(areasOf(stack, labels)).toEqual(['shared look']);
	});
});

describe('stacksTable', () => {
	it('writes a row for each open stack', () => {
		const [, djs] = stacksTable(open, labels).split('\n').slice(4);

		expect(stacksTable(open, labels)).toContain(
			'| Stack | Issues | Pull requests | Areas | State |\n| -- | -- | -- | -- | -- |'
		);
		expect(djs).toMatch(
			/^\| feat\\\(web\\\): an unclaimed DJ's page at \/dj\/rkey\/name \| \[LOC-287\]\(https:\/\/linear\.app\/localnetwork\/issue\/LOC-287\), /
		);
		expect(djs).toContain(
			' and 4 more | [#884](https://github.com/cutenode/localnetwork/pull/884) to [#899](https://github.com/cutenode/localnetwork/pull/899) (16) | '
		);
		expect(djs).toContain('web: bookings, ');
		expect(djs).toMatch(/ \| 0 of 16 approved \|$/);
	});

	it("escapes a title's Markdown, so it can't add links or pictures to the document", () => {
		const title = String.raw`[click](https://evil) ![x](y) <img src=x> *b* _i_ ` + '`c` #1 ~s~ \\ a\nb';

		const row = stacksTable([pull(1, 'main', 'a', { title }), pull(2, 'a', 'b')], labels)
			.split('\n')
			.at(-1);

		expect(row).toContain(
			'| ' +
				String.raw`\[click\]\(https://evil\) \!\[x\]\(y\) \<img src=x\> \*b\* \_i\_ ` +
				'\\`c\\` \\#1 \\~s\\~ \\\\ a b | none | '
		);
	});

	it('says when no stack is open', () => {
		expect(stacksTable([pull(1, 'main', 'a')], labels)).toMatch(/\n\nNo stacks are open\.$/);
	});

	it('counts drafts and approvals, keeps a title from breaking the table, and says none for no issues or areas', () => {
		const stack = [
			pull(1, 'main', 'a', { title: 'a | b', reviewDecision: 'APPROVED' }),
			pull(2, 'a', 'b', { isDraft: true })
		];

		expect(stacksTable(stack, labels).split('\n').at(-1)).toBe(
			'| a \\| b | none | [#1](https://github.com/cutenode/localnetwork/pull/1) to [#2](https://github.com/cutenode/localnetwork/pull/2) (2) | none | 1 of 2 approved, 1 draft |'
		);
	});
});
