import { describe, expect, it } from 'vitest';
import { emulated } from './screens-browser.ts';

describe('emulated', () => {
	it('runs the amd64 browser natively on an x64 machine, as on CI', () => {
		expect(emulated('x64')).toBe(false);
	});

	it.each(['arm64', 'arm', 'ia32', 'riscv64'])('emulates it on %s', (arch) => {
		expect(emulated(arch)).toBe(true);
	});
});
