import { deflateSync } from 'node:zlib';

/**
 * A PNG header with the given size, enough for type sniffing and reading dimensions. `seed` goes in its data, so
 * pictures of the same size can still be told apart by their CIDs.
 */
export function pngBytes(width: number, height: number, seed = ''): Uint8Array<ArrayBuffer> {
	const ihdr = Buffer.alloc(25);
	ihdr.writeUInt32BE(13, 0);
	ihdr.write('IHDR', 4);
	ihdr.writeUInt32BE(width, 8);
	ihdr.writeUInt32BE(height, 12);
	ihdr[16] = 8;
	ihdr[17] = 2;

	return Uint8Array.from(
		Buffer.concat([
			Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
			ihdr,
			deflateSync(Buffer.from(seed.padEnd(8, '\0')))
		])
	);
}
