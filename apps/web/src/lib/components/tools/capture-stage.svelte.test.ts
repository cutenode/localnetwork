import * as fc from 'fast-check';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { captureStage } from './capture-stage.svelte.ts';

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('captureStage', () => {
	it('opens on the first capture', () => {
		const { stage } = stageOf();

		expect([...stage.picked]).toEqual([0]);
		expect(stage.showing).toBe(0);
		expect(stage.busy).toBe(false);
	});

	it('loads a selected capture and keeps the last one up, busy, until it settles', () => {
		const { stage, select } = stageOf();

		select(2);

		expect(stage.picked.has(2)).toBe(true);
		expect(stage.showing).toBe(0);
		expect(stage.busy).toBe(true);
	});

	it('shows the selected capture once it settles', () => {
		const { stage, select } = stageOf();
		select(2);

		stage.settle(2);
		flushSync();

		expect(stage.showing).toBe(2);
		expect(stage.busy).toBe(false);
	});

	it('keeps a capture that settles after it was passed over in the background, and shows it at once when picked again', () => {
		const { stage, select } = stageOf();
		select(1);
		select(2);

		stage.settle(1);
		flushSync();
		const meanwhile = stage.showing;
		select(1);

		expect(meanwhile).toBe(0);
		expect(stage.showing).toBe(1);
	});

	it('waits for the first capture too when it never settled', () => {
		const { stage, select } = stageOf();
		select(1);
		stage.settle(1);
		flushSync();

		select(0);

		expect(stage.showing).toBe(1);
		expect(stage.busy).toBe(true);
	});

	it('loads a selected capture only after the dwell', () => {
		const { stage, select } = stageOf({ dwell: 150 });
		select(1);

		vi.advanceTimersByTime(149);
		const early = stage.picked.has(1);
		vi.advanceTimersByTime(1);

		expect(early).toBe(false);
		expect(stage.picked.has(1)).toBe(true);
	});

	it('loads nothing for captures passed over within the dwell', () => {
		const { stage, select } = stageOf({ dwell: 150 });

		select(1);
		vi.advanceTimersByTime(100);
		select(2);
		vi.advanceTimersByTime(150);

		expect([...stage.picked]).toEqual([0, 2]);
	});

	it('starts loading a capture pointed at for the dwell, without showing it', () => {
		const { stage } = stageOf({ dwell: 150 });

		stage.load(3);
		vi.advanceTimersByTime(150);
		flushSync();

		expect(stage.picked.has(3)).toBe(true);
		expect(stage.showing).toBe(0);
		expect(stage.busy).toBe(false);
	});

	it('drops a waiting load once its component is gone', () => {
		const { stage, select, destroy } = stageOf({ dwell: 150 });
		select(1);

		destroy();
		vi.advanceTimersByTime(150);

		expect(stage.picked.has(1)).toBe(false);
	});

	it('loads the captures either side of the selected one once it settles, wrapping at the ends', () => {
		const { stage } = stageOf({ count: () => 4 });
		const before = [...stage.picked];

		stage.settle(0);

		expect(before).toEqual([0]);
		expect(sorted(stage.picked)).toEqual([0, 1, 3]);
	});

	it('loads the neighbors of a capture that settled in the background once it is picked', () => {
		const { stage, select } = stageOf({ count: () => 5 });
		stage.load(2);
		stage.settle(2);
		const before = sorted(stage.picked);

		select(2);

		expect(before).toEqual([0, 2]);
		expect(sorted(stage.picked)).toEqual([0, 1, 2, 3]);
	});

	it.each([{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }])(
		'loads only what is selected while the connection is %o',
		(connection) => {
			saving(connection);
			const { stage, select } = stageOf({ dwell: 150, count: () => 4 });

			stage.load(2);
			vi.advanceTimersByTime(150);
			stage.settle(0);
			select(1);
			vi.advanceTimersByTime(150);
			stage.settle(1);

			expect(sorted(stage.picked)).toEqual([0, 1]);
		}
	);

	it('preloads as usual on a 3G connection', () => {
		saving({ effectiveType: '3g', saveData: false });
		const { stage } = stageOf({ count: () => 4 });

		stage.load(2);
		stage.settle(0);

		expect(sorted(stage.picked)).toEqual([0, 1, 2, 3]);
	});

	it('only ever shows the first capture or one that settled, and shows the selected one once it has', async () => {
		const action = fc.oneof(
			fc.record({ select: fc.nat({ max: 4 }) }),
			fc.record({ settle: fc.nat({ max: 4 }) }),
			fc.record({ point: fc.nat({ max: 4 }) }),
			fc.record({ wait: fc.nat() })
		);

		await fc.assert(
			fc.property(fc.option(fc.nat(), { nil: undefined }), fc.array(action), (dwell, actions) => {
				const { stage, select, destroy } = stageOf({ dwell });
				const settled = new Set<number>();
				let selected = 0;

				try {
					for (const step of actions) {
						if ('select' in step) select((selected = step.select));
						else if ('settle' in step) {
							settled.add(step.settle);
							stage.settle(step.settle);
						} else if ('point' in step) stage.load(step.point);
						else vi.advanceTimersByTime(step.wait);
						flushSync();

						expect(stage.showing === 0 || settled.has(stage.showing)).toBe(true);
						expect(!settled.has(selected) || stage.showing === selected).toBe(true);
					}
				} finally {
					destroy();
				}
			})
		);
	});
});

// Helpers

/** A stage over a row of captures, with `select` standing in for the component's selected prop. */
function stageOf(options?: Parameters<typeof captureStage>[1]) {
	let selected = $state(0);
	let stage!: ReturnType<typeof captureStage>;

	const destroy = $effect.root(() => {
		stage = captureStage(() => selected, options);
	});

	flushSync();

	return {
		stage,
		destroy,
		select: (i: number) => {
			selected = i;
			flushSync();
		}
	};
}

/** The captures that may load, in order. */
const sorted = (picked: Iterable<number>) => [...picked].sort((a, b) => a - b);

/** Has the browser report `connection` as its Network Information until the test ends. */
function saving(connection: { saveData?: boolean; effectiveType?: string }) {
	Object.defineProperty(navigator, 'connection', { value: connection, configurable: true });
	onTestFinished(() => {
		Reflect.deleteProperty(navigator, 'connection');
	});
}
