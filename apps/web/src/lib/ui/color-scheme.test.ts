import { describe, expect, it } from 'vitest';
import { colorScheme } from '@localnetwork/ui/color-scheme.ts';

describe('colorScheme', () => {
	it('is Dark for everyone while Light is off, whatever the cookie says', () => {
		expect(colorScheme(false, undefined)).toBe('dark');
		expect(colorScheme(false, 'light')).toBe('dark');
		expect(colorScheme(false, 'green')).toBe('dark');
	});

	it("follows the visitor's pick once Light is on, and the system otherwise", () => {
		expect(colorScheme(true, 'light')).toBe('light');
		expect(colorScheme(true, 'dark')).toBe('dark');
		expect(colorScheme(true, 'green')).toBe('green');
		expect(colorScheme(true, undefined)).toBe('auto');
		expect(colorScheme(true, 'auto')).toBe('auto');
		expect(colorScheme(true, '<script>')).toBe('auto');
	});
});
