import { describe, expect, it } from 'vitest';
import { METRICS } from '../coverage/coverage.ts';
import { drops, type Numbers, table, warning } from './compare.ts';

// The Rust targets' metrics (llvm-cov) and the website's (istanbul, apps/web/scripts/lib/fuzz.ts).
const WEB = ['lines', 'branches', 'functions'] as const;

const all = (value: number) => ({ lines: value, functions: value, regions: value });

describe('drops', () => {
	it('names each metric that fell by a tenth of a point or more', () => {
		const now: Numbers<(typeof METRICS)[number]> = {
			anlz: { lines: 80, functions: 70, regions: 59.95 },
			wav: all(50)
		};

		expect(drops(METRICS, now, { anlz: all(60), wav: all(50.1) })).toEqual([
			'wav: lines 50% (was 50.1%), functions 50% (was 50.1%), regions 50% (was 50.1%)'
		]);
		expect(drops(METRICS, now, { anlz: { lines: 80, functions: 72.5, regions: 60 } })).toEqual([
			'anlz: functions 70% (was 72.5%)'
		]);
	});

	it('counts a tenth that floating point makes a little less, and no smaller fall', () => {
		expect(drops(METRICS, { wav: all(60.2) }, { wav: all(60.3) })).toHaveLength(1);
		expect(drops(METRICS, { wav: all(60.21) }, { wav: all(60.3) })).toEqual([]);
	});

	it('leaves alone a target with no number last time', () => {
		expect(drops(METRICS, { peers: all(10) }, { anlz: all(90) })).toEqual([]);
	});

	it("reads only the caller's metrics, in its order", () => {
		const kept = { range: { lines: 95.65, branches: 97.05, functions: 100 } };
		const now = { range: { lines: 90, branches: 94.11, functions: 100 } };

		expect(drops(WEB, now, kept)).toEqual(['range: lines 90% (was 95.65%), branches 94.11% (was 97.05%)']);
		expect(drops(['functions', 'branches'], now, kept)).toEqual(['range: branches 94.11% (was 97.05%)']);
	});
});

describe('warning', () => {
	it('is a GitHub warning annotation for the line', () => {
		expect(warning('range: lines 1% (was 2%)')).toBe('::warning title=Fuzz coverage dropped::range: lines 1% (was 2%)');
	});
});

describe('table', () => {
	const now = { anlz: { lines: 80.5, functions: 70, regions: 60.25 }, peers: all(10) };

	it("gives each target's change since the last numbers, under the caller's intro", () => {
		expect(table(METRICS, now, { anlz: { lines: 80, functions: 71.25, regions: 60.25 } }, 'Since last week.')).toEqual([
			'## Fuzz coverage',
			'',
			'Since last week.',
			'',
			'| Target | Lines | Functions | Regions |',
			'| --- | ---: | ---: | ---: |',
			'| anlz | 80.5% (+0.5) | 70% (-1.25) | 60.25% (same) |',
			'| peers | 10% | 10% | 10% |'
		]);
	});

	it('shows no change when there was nothing to compare with', () => {
		expect(table(METRICS, now, undefined, '').slice(-2)).toEqual([
			'| anlz | 80.5% | 70% | 60.25% |',
			'| peers | 10% | 10% | 10% |'
		]);
	});

	it("has a column for each of the caller's metrics, in its order", () => {
		const kept = { range: { lines: 90, branches: 80, functions: 100 } };

		expect(table(WEB, { range: { lines: 95.5, branches: 80, functions: 100 } }, kept, '').slice(-3)).toEqual([
			'| Target | Lines | Branches | Functions |',
			'| --- | ---: | ---: | ---: |',
			'| range | 95.5% (+5.5) | 80% (same) | 100% (same) |'
		]);
	});
});
