import { afterEach, describe, expect, it, vi } from 'vitest';
import { report } from './outcome.ts';

describe('report', () => {
	afterEach(() => {
		process.exitCode = undefined;
		vi.restoreAllMocks();
	});

	it('prints each line and exits 0 when the command passed', () => {
		const printed: string[] = [];
		vi.spyOn(console, 'log').mockImplementation((line: string) => printed.push(line));

		report({ lines: ['one', 'two'], ok: true });

		expect(printed).toEqual(['one', 'two']);
		expect(process.exitCode).toBe(0);
	});

	it('exits 1 when it failed', () => {
		vi.spyOn(console, 'log').mockImplementation(() => undefined);

		report({ lines: ['broke'], ok: false });

		expect(process.exitCode).toBe(1);
	});
});
