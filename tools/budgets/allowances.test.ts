// A release instruction count runs a whole command, and it moves when code the command never runs
// changes, because the binary's layout and inlining shift with it. Its `noise` is the most a change
// outside the command has moved it, and an allowance under twice that fails merge groups on noise
// alone (LOC-1435).
import { describe, expect, it } from 'vitest';
import { type Metric, areasOf } from './budgets.ts';

const counts = areasOf('release').flatMap(([area, { metrics }]) =>
	Object.entries(metrics).flatMap(([name, metric]): [string, Metric][] =>
		metric.unit === 'instructions' ? [[`${area}/${name}`, metric]] : []
	)
);

describe('release instruction counts', () => {
	it('are budgeted', () => {
		expect(counts.length).toBeGreaterThan(0);
	});
	it.each(counts)('%s allows twice its noise', (_, { allowance, noise }) => {
		expect(noise, 'no noise: measure how far unrelated merge groups move it').toBeTypeOf('number');
		expect(allowance).toBeGreaterThanOrEqual(2 * (noise ?? 0));
	});
});
