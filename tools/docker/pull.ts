import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** How many times each image's sources are tried before their errors are thrown. */
const ATTEMPTS = 3;

const DOCKER_HUB = new Set(['docker.io', 'index.docker.io', 'registry-1.docker.io']);

/**
 * Where `image` is pulled from, in order. A Docker Hub image comes from Google's mirror of it first, then, for an
 * official one, from Amazon's, and from Docker Hub last: CI pulls anonymously, and Docker Hub's rate limit, which every
 * job on a runner shares, failed whole runs (LOC-1585). An image from any other registry comes from that registry.
 */
export const sources = (image: string): string[] => {
	const [first = '', ...rest] = image.split('/');
	const hasRegistry = rest.length > 0 && /[.:]|^localhost$/.test(first);

	if (hasRegistry && !DOCKER_HUB.has(first)) return [image];

	const path = hasRegistry ? rest.join('/') : image;
	const hubPath = path.includes('/') ? path : `library/${path}`;
	const official = hubPath.startsWith('library/') ? [`public.ecr.aws/docker/${hubPath}`] : [];

	return [`mirror.gcr.io/${hubPath}`, ...official, image];
};

/** The name Docker runs `image` by once it's pulled: the image without its digest. */
const tagged = (image: string): string => image.replace(/@.*$/, '');

/**
 * Whether Docker has `image` under its name and tag, and, when it's pinned, as that digest from whichever source it
 * came from. Docker's classic image store finds a `name:tag@digest` only in the repository it was pulled from, so the
 * digest is checked here and callers run the image by `name:tag` with `--pull=never`.
 */
const has = async (image: string): Promise<boolean> => {
	const pinned = image.split('@')[1];

	const digests = await execFileAsync('docker', [
		'image',
		'inspect',
		'--format',
		'{{json .RepoDigests}}',
		tagged(image)
	]).then(
		// SAFETY: Docker prints RepoDigests as a JSON list of `repository@digest`.
		({ stdout }) => JSON.parse(stdout) as string[],
		() => undefined
	);

	return digests !== undefined && (pinned === undefined || digests.some((digest) => digest.endsWith(`@${pinned}`)));
};

/**
 * Pulls each image Docker doesn't have yet, trying its sources in order, and returns the names to run them by. A pull
 * from a mirror is tagged with the image's own name, and kept only once Docker has it as the pinned digest. A registry
 * can drop one layer's download, and `docker pull` then fails at once without trying it again (mcr.microsoft.com's
 * "httpReadSeeker: failed open" on main, LOC-1479), so when every source fails they're tried again after a pause,
 * keeping the layers already pulled. CI's jobs run this before their tests, so no test run waits on a download.
 */
export async function pullMissingImages(
	images: readonly string[],
	{ platform, pauseMs = 15_000 }: { platform?: string; pauseMs?: number } = {}
): Promise<string[]> {
	for (const image of images) {
		if (await has(image)) continue;

		console.warn(`Pulling ${image} (first run only)`);

		for (let attempt = 1; !(await pullFromAny(image, platform)); attempt++) {
			if (attempt === ATTEMPTS) throw new Error(`Couldn't pull ${image} from ${sources(image).join(', ')}`);

			await sleep(pauseMs * attempt);
		}
	}

	return images.map(tagged);
}

/** Pulls `image` from the first of its sources that has it, and says whether one did. */
async function pullFromAny(image: string, platform: string | undefined): Promise<boolean> {
	for (const source of sources(image)) {
		try {
			await execFileAsync('docker', platform ? ['pull', '--platform', platform, source] : ['pull', source]);
			await execFileAsync('docker', ['tag', source, tagged(image)]);
		} catch (error) {
			// SAFETY: execFile rejects with an Error, its message holding the command's stderr.
			console.warn(`Pulling ${image} from ${source} failed: ${(error as Error).message.trim()}`);
			continue;
		}

		if (await has(image)) {
			console.warn(`Pulled ${image} from ${source}`);

			return true;
		}

		console.warn(`${source} isn't ${image}: its digest differs`);
	}

	return false;
}
