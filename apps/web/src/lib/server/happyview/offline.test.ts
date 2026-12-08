import { describe, expect, it } from 'vitest';
import { silentLogger } from '../logger.ts';
import { writtenLog } from '../testing/written-log.ts';
import { HappyViewClient, HappyViewError } from './client';
import { unlessOffline } from './offline';

describe('unlessOffline', () => {
	it('passes the answer through', async () => {
		expect(await unlessOffline(silentLogger, async () => 12)).toBe(12);
	});

	it('answers null and logs when HappyView is down', async () => {
		const down = new HappyViewError(503, 'HappyView /xrpc: fetch failed');

		const { logger, lines } = writtenLog();

		expect(await unlessOffline(logger, () => Promise.reject(down))).toBeNull();
		expect(lines.map((line) => line.message)).toEqual(['directory offline']);
	});

	it('names the query and its param keys, never their values', async () => {
		const client = new HappyViewClient({
			url: 'http://happyview.test',
			fetch: async () => Response.json({ error: 'InvalidRequest' }, { status: 400 })
		});

		const { logger, lines, notes } = writtenLog();

		const search = () =>
			client.query('searchPerformers', { q: 'deep house', country: 'DE', kinds: [], limit: undefined });

		expect(await unlessOffline(logger, search)).toBeNull();
		expect(notes()).toMatchObject([
			{ message: 'directory offline', query: { name: 'searchPerformers', params: ['q', 'country'] } }
		]);
		expect(JSON.stringify(lines)).not.toMatch(/deep|DE"/);
	});

	it('still throws errors that are not the directory being down', async () => {
		await expect(unlessOffline(silentLogger, () => Promise.reject(new Error('bug')))).rejects.toThrow('bug');
	});
});
