import { expect, it } from 'vitest';
import { hueFor, initials } from '@localnetwork/ui/monogram.ts';

it('derives initials and stable hues', () => {
	expect(initials('Neon Tide')).toBe('NT');
	expect(initials('saffron')).toBe('SA');
	expect(initials('!!!')).toBe('?');
	expect(hueFor('abc')).toBe(hueFor('abc'));
	expect(hueFor('abc')).toBeGreaterThanOrEqual(0);
});
