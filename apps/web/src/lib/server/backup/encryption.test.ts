import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, KEY_BYTES } from './encryption';

const key = Buffer.alloc(KEY_BYTES, 1);

/** Runs `chunks` through a pipeline step, as `pipeline` would, and collects what comes out. */
const through = (step: (source: AsyncIterable<Buffer>) => AsyncIterable<Buffer>, chunks: Buffer[]) =>
	buffer(Readable.from(step(Readable.from(chunks))));

// Cuts `data` into pieces of `size` bytes, as a file or network stream would hand it over.
const pieces = (data: Buffer, size: number) =>
	Array.from({ length: Math.ceil(data.length / size) }, (_, i) => data.subarray(i * size, (i + 1) * size));

describe('encrypt and decrypt', () => {
	const plaintext = randomBytes(5000);

	it.each([1, 7, 13, 16, 29, 4096, 100_000])('round-trip, whatever size of chunk arrives (%i bytes)', async (size) => {
		const sealed = await through(encrypt(key), pieces(plaintext, 1000));

		expect(sealed.includes(plaintext.subarray(0, 64))).toBe(false);
		expect(await through(decrypt(key), pieces(sealed, size))).toEqual(plaintext);
	});

	it('round-trips nothing at all', async () => {
		expect(await through(decrypt(key), [await through(encrypt(key), [])])).toEqual(Buffer.alloc(0));
	});

	it('encrypts the same plaintext differently each time', async () => {
		const [a, b] = await Promise.all([through(encrypt(key), [plaintext]), through(encrypt(key), [plaintext])]);

		expect(a.equals(b)).toBe(false);
	});

	it('refuses the wrong key, a changed byte and a cut-short file', async () => {
		const sealed = await through(encrypt(key), [plaintext]);
		const changed = Buffer.from(sealed);
		changed[100] ^= 1;

		const wrong = /could not decrypt: the key is wrong/;
		await expect(through(decrypt(Buffer.alloc(KEY_BYTES, 2)), [sealed])).rejects.toThrow(wrong);
		await expect(through(decrypt(key), [changed])).rejects.toThrow(wrong);
		await expect(through(decrypt(key), [sealed.subarray(0, -1)])).rejects.toThrow(wrong);
		await expect(through(decrypt(key), [sealed.subarray(0, 27)])).rejects.toThrow(/too short/);
		await expect(through(decrypt(key), [sealed.subarray(0, 5)])).rejects.toThrow(/too short/);
	});
});
