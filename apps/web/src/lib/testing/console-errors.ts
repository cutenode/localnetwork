import { afterEach, beforeEach, type MockInstance, vi } from 'vitest';

// A browser test (component or story) fails when something logs a console error, which otherwise only shows in the
// run's output. Uncaught errors already fail the run: Vitest reports them as unhandled.
let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
	consoleError = vi.spyOn(console, 'error');
});

afterEach(() => {
	const logged = consoleError.mock.calls.map((args) => args.map(String).join(' '));

	consoleError.mockRestore();

	if (logged.length > 0) throw new Error(`The test logged ${logged.length} console error(s):\n${logged.join('\n')}`);
});
