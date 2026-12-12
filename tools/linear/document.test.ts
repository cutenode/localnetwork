import { describe, expect, it } from 'vitest';
import { checkedIn, stacksOf, staticText, withStacks } from './document.ts';
import { recordedEvent } from './fakes.ts';

const live = recordedEvent().document?.content ?? '';

describe('the pinned document', () => {
	it('matches working-with-bnb.md outside the stacks section, as it was on 2026-12-09', () => {
		expect(staticText(live)).toBe(checkedIn());
		expect(stacksOf(live)).toMatch(/^Kept current by bnb's side/);
	});

	it('puts a new stacks section in place of the old one and keeps the rest', () => {
		const written = withStacks(live, 'No stacks are open.');

		expect(stacksOf(written)).toBe('No stacks are open.');
		expect(staticText(written)).toBe(staticText(live));
		expect(written).toContain('## Stacks open now\n\nNo stacks are open.\n\n## Questions');
	});

	it('handles a stacks section at the end', () => {
		expect(withStacks('Intro\n\n## Stacks open now\n\nold', 'new')).toBe('Intro\n\n## Stacks open now\n\nnew');
	});

	it('fails without the stacks heading', () => {
		expect(() => stacksOf('# Something else')).toThrow('The document has no "## Stacks open now" heading');
	});
});
