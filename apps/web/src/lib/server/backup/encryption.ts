import { createCipheriv, createDecipheriv, type DecipherGCM, randomBytes } from 'node:crypto';

// AES-256-GCM from Node's own crypto. An encrypted file is the IV, the ciphertext, then GCM's auth
// tag, so it streams both ways without holding the file in memory.
const ALGORITHM = 'aes-256-gcm';

export const KEY_BYTES = 32;

const IV_BYTES = 12;

const TAG_BYTES = 16;

type Chunks = AsyncIterable<Buffer>;

/** A `pipeline` step that encrypts what passes through it with `key` (32 bytes). */
export const encrypt = (key: Buffer) =>
	async function* (source: Chunks) {
		const iv = randomBytes(IV_BYTES);
		const cipher = createCipheriv(ALGORITHM, key, iv);
		yield iv;

		for await (const chunk of source) yield cipher.update(chunk);
		yield cipher.final();
		yield cipher.getAuthTag();
	};

/**
 * A `pipeline` step that decrypts what `encrypt` wrote. Its output is only whole once the pipeline
 * resolves: with the wrong key, or a file that was changed or cut short, it rejects at the end.
 */
export const decrypt = (key: Buffer) =>
	async function* (source: Chunks) {
		let decipher: DecipherGCM | undefined;
		let pending = Buffer.alloc(0);

		for await (const chunk of source) {
			pending = Buffer.concat([pending, chunk]);

			if (!decipher) {
				if (pending.length < IV_BYTES) continue;
				decipher = createDecipheriv(ALGORITHM, key, pending.subarray(0, IV_BYTES));
				pending = pending.subarray(IV_BYTES);
			}

			// The last TAG_BYTES might be the tag, so they're held back until the source ends.
			if (pending.length > TAG_BYTES) {
				yield decipher.update(pending.subarray(0, -TAG_BYTES));
				pending = pending.subarray(-TAG_BYTES);
			}
		}

		if (!decipher || pending.length < TAG_BYTES) throw new Error('too short to be an encrypted file');
		decipher.setAuthTag(pending);

		try {
			yield decipher.final();
		} catch {
			throw new Error('could not decrypt: the key is wrong, or the file was changed or cut short');
		}
	};
