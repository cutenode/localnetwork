import log from 'internal.logging';

/**
 * What `decide` makes of the record at `uri`, or a skip when it throws. HappyView keeps the whole record when its script
 * fails, so a failed read or an unset script variable has to turn into a skip here.
 */
export async function skipOnError<T>(uri: string, decide: () => T | Promise<T>): Promise<T | null> {
	try {
		return await decide();
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		log.info(`skipped ${uri}: ${reason}`, { uri, reason });

		return null;
	}
}
