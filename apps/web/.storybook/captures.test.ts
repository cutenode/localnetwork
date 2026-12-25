import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { captures, FILES, FILES_URL } from './captures.ts';

describe('captures', () => {
	let server: ViteDevServer;
	let origin: string;

	beforeAll(async () => {
		server = await createServer({
			configFile: false,
			root: import.meta.dirname,
			logLevel: 'silent',
			server: { host: '127.0.0.1', port: 0 },
			plugins: [captures()]
		});
		await server.listen();
		// SAFETY: a listening server has the address it bound.
		origin = server.resolvedUrls!.local[0].replace(/\/$/, '');
	});

	afterAll(() => server.close());

	it('serves each encoded file at the URL the pictures name, with its type', async () => {
		// `pnpm fixtures:captures` writes at least one file.
		const name = readdirSync(FILES)[0];
		const response = await fetch(`${origin}${FILES_URL}${name}`);

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/avif');
		expect(Buffer.from(await response.arrayBuffer())).toEqual(readFileSync(join(FILES, name)));
	});

	it('leaves a file it has none of to the rest of the server', async () => {
		const response = await fetch(`${origin}${FILES_URL}missing.avif`);

		expect(response.headers.get('content-type')).not.toBe('image/avif');
	});
});
