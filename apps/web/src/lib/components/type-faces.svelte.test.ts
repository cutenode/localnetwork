import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { djProfileSchema } from '#lib/dj-schema.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import DjStats from './DjStats.svelte';
import MixReport from './mix/MixReport.svelte';
// The faces come from the site's stylesheet, so the tests draw with it.
import '../../routes/layout.css';

/** The first family an element draws in, without its quotes. */
const face = (element: Element) => getComputedStyle(element).fontFamily.split(',')[0].replaceAll('"', '');

beforeEach(() => page.viewport(1280, 800));

afterEach(() => page.viewport(414, 896));

describe('stats at a heading size', () => {
	it('keep DjStats in the data face', async () => {
		const profile = djProfileSchema.parse({
			generatedAt: '2026-10-01T00:00:00Z',
			tempo: { low: 120, high: 124, median: 122 }
		});

		await render(DjStats, { profile });

		expect(face(page.getByText(/^120–124/).element())).toBe('JetBrains Mono Variable');
	});

	it("keep the mix report's stats in the data face", async () => {
		await render(MixReport, { report: sampleReport });

		const coverage = page.getByRole('definition').filter({ hasText: /^\d+%$/ });
		expect(face(coverage.element())).toBe('JetBrains Mono Variable');
	});
});
