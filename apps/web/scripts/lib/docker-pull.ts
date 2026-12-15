import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** How many times a pull is tried before its error is thrown. */
const ATTEMPTS = 3;

/**
 * Pulls each image Docker doesn't have yet. A registry can drop one layer's download, and `docker pull` then fails at
 * once without trying it again (mcr.microsoft.com's "httpReadSeeker: failed open" on main, LOC-1479), so a failed pull
 * is tried again after a pause, keeping the layers it already has. CI's jobs run this in a step of their own before
 * their tests, so no test run waits on a download.
 */
export async function pullMissingImages(
	images: readonly string[],
	{ platform, pauseMs = 15_000 }: { platform?: string; pauseMs?: number } = {}
): Promise<void> {
	for (const image of images) {
		const hasImage = await execFileAsync('docker', ['image', 'inspect', image]).then(
			() => true,
			() => false
		);

		if (hasImage) continue;

		console.log(`Pulling ${image} (first run only)`);

		const args = platform ? ['pull', '--platform', platform, image] : ['pull', image];

		for (let attempt = 1; ; attempt++) {
			try {
				await execFileAsync('docker', args);
				break;
			} catch (error) {
				if (attempt === ATTEMPTS) throw error;

				// SAFETY: execFile rejects with an Error, its message holding the command's stderr.
				console.warn(`Pulling ${image} failed (try ${attempt} of ${ATTEMPTS}): ${(error as Error).message.trim()}`);
				await sleep(pauseMs * attempt);
			}
		}
	}
}
