/** The port environment variable `name` sets, or `fallback` when it's unset or empty. */
function port(name: string, fallback: number) {
	const value = process.env[name];

	if (!value) return fallback;
	const number = Number(value);

	if (!/^\d+$/.test(value) || number < 1 || number > 65_535) {
		throw new Error(`${name} is ${JSON.stringify(value)}, which isn't a port (1 to 65535)`);
	}

	return number;
}

/**
 * The end-to-end network's ports: the app's, then its own PLC's and PDS's. Set them in the environment to run two
 * checkouts' tests at once, or to get out of the way of something else on a default port.
 */
export const APP_PORT = port('E2E_APP_PORT', 5199);

export const PLC_PORT = port('E2E_PLC_PORT', 2682);

export const PDS_PORT = port('E2E_PDS_PORT', 2683);
