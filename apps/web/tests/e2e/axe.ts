import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/**
 * Every WCAG 2.2 A or AA problem, or best-practice finding, axe sees in the page as it is now, but the `skipped` rules.
 * The same levels the stories check (.storybook/preview.ts), so a page built from passing stories is held to them too.
 */
export async function violations(page: Page, skipped: string[] = []): Promise<string[]> {
	// A control that just changed state may still be fading between its colours, and axe would measure them halfway.
	// A loop (a spinner, a skeleton's pulse) never finishes, so only animations with an end are waited for.
	await page.evaluate(() =>
		Promise.allSettled(
			document
				.getAnimations()
				.filter(
					(animation) => animation.playState === 'running' && animation.effect?.getComputedTiming().endTime !== Infinity
				)
				.map((animation) => animation.finished)
		)
	);

	const results = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
		.disableRules(skipped)
		.analyze();

	return results.violations.map(
		({ id, help, nodes }) => `${id}: ${help} (${nodes.map((node) => node.target.join(' ')).join(', ')})`
	);
}

/** Fails on any of the page's violations. */
export async function expectAccessible(page: Page) {
	expect(await violations(page), `axe on ${page.url()}`).toEqual([]);
}
