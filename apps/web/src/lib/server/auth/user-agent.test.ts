import { describe, expect, it } from 'vitest';
import { browserLabel } from './user-agent';

const CHROME_MAC =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

const SAFARI_IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';

describe('browserLabel', () => {
	it('names the browser, its major version and the OS, leaving out the version browsers freeze', () => {
		expect(browserLabel(CHROME_MAC)).toBe('Chrome 141, macOS');
		expect(browserLabel(SAFARI_IPHONE)).toBe('Safari 26, iOS');
	});

	it('gives nothing for a client that names no browser', () => {
		expect(browserLabel('curl/8.1.2')).toBeUndefined();
		expect(browserLabel(null)).toBeUndefined();
	});
});
