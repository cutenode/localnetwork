import { BSKY_LABELER_DID, type ComAtprotoLabelDefs } from '@atproto/api';
import type { DidDocument } from '@atproto/common-web';
import { describe, expect, it } from 'vitest';
import { silentLogger } from '../logger';
import { liftedLabel, TAKEDOWN_AT, takedownLabel } from '../testing/labels';
import { writtenLog } from '../testing/written-log';
import { cachedTakedowns, labelerName, labelerQuery, takedownLookup, takedownOf } from './takedown-labels';

const MARA = 'did:plc:mara';

const SET = `at://${MARA}/computer.localnetwork.dj.set/3kset`;

const OTHER_LABELER = 'did:plc:otherlabeler';

const TAKEDOWN = { src: BSKY_LABELER_DID, val: '!takedown', cts: TAKEDOWN_AT };

describe('takedownOf', () => {
	it('should find a !takedown or !suspend label in force, and nothing in other labels', () => {
		expect(takedownOf([takedownLabel(MARA)])).toEqual(TAKEDOWN);
		expect(takedownOf([takedownLabel(MARA, { val: '!suspend' })])).toMatchObject({ val: '!suspend' });
		expect(takedownOf([takedownLabel(MARA, { val: '!hide' }), takedownLabel(MARA, { val: 'porn' })])).toBeNull();
		expect(takedownOf([])).toBeNull();
	});

	it('should lift a takedown its negation came after, whichever order they arrive in, and keep one applied again', () => {
		expect(takedownOf([takedownLabel(MARA), liftedLabel(MARA)])).toBeNull();
		expect(takedownOf([liftedLabel(MARA), takedownLabel(MARA)])).toBeNull();

		const again = takedownLabel(MARA, { cts: '2026-12-05T10:00:00.000Z' });

		expect(takedownOf([takedownLabel(MARA), liftedLabel(MARA), again])).toEqual({ ...TAKEDOWN, cts: again.cts });
	});

	it("should keep one subject's takedown when another's is lifted", () => {
		expect(takedownOf([takedownLabel(MARA), liftedLabel(SET)])).toEqual(TAKEDOWN);
	});

	it('should let an expired takedown lapse', () => {
		const until = takedownLabel(MARA, { val: '!suspend', exp: '2026-12-10T00:00:00.000Z' });

		expect(takedownOf([until], Date.parse('2026-12-09T23:59:59.000Z'))).toMatchObject({ val: '!suspend' });
		expect(takedownOf([until], Date.parse('2026-12-10T00:00:00.000Z'))).toBeNull();
	});
});

/** A labeler whose DID document names `service` (none when null), answering queryLabels with `labels`. */
function labeler(service: string | null, labels: ComAtprotoLabelDefs.Label[]) {
	const asked: URL[] = [];

	const doc: DidDocument = {
		id: BSKY_LABELER_DID,
		service: service ? [{ id: '#atproto_labeler', type: 'AtprotoLabeler', serviceEndpoint: service }] : []
	};

	const identity = {
		resolveDidDocument: async (did: string) => {
			if (did !== BSKY_LABELER_DID) throw new Error(`could not resolve ${did}`);

			return doc;
		},
		serviceApiFetch: async (input: RequestInfo | URL) => {
			const url = new URL(input instanceof Request ? input.url : input);
			asked.push(url);

			return url.pathname === '/xrpc/com.atproto.label.queryLabels'
				? Response.json({ labels })
				: Response.json({ error: 'MethodNotImplemented' }, { status: 501 });
		}
	};

	return { query: labelerQuery(identity, BSKY_LABELER_DID), asked };
}

describe('labelerQuery', () => {
	it('should ask the labeler service its DID document names for its own labels on the subjects', async () => {
		// Arrange
		const { query, asked } = labeler('https://mod.test', [takedownLabel(MARA)]);

		// Act
		const labels = await query([MARA, SET]);

		// Assert
		expect(labels).toEqual([takedownLabel(MARA)]);
		expect(
			asked.map((url) => [url.origin, url.searchParams.getAll('uriPatterns'), url.searchParams.get('sources')])
		).toEqual([['https://mod.test', [MARA, SET], BSKY_LABELER_DID]]);
	});

	it('should fail when the labeler has no labeler service', async () => {
		await expect(labeler(null, []).query([MARA])).rejects.toThrow(`${BSKY_LABELER_DID} has no labeler service`);
	});
});

describe('cachedTakedowns', () => {
	/** A lookup over `labels`, failing while `down` is set, that counts how often it's asked. */
	const source = () => {
		const labels: ComAtprotoLabelDefs.Label[] = [];
		const state = { labels, down: false, asked: 0 };

		const lookup = takedownLookup(async (subjects) => {
			state.asked += 1;

			if (state.down) throw new Error('labeler down');

			return state.labels.filter((label) => subjects.includes(label.uri));
		});

		return { state, lookup };
	};

	it('should answer from what it kept until the answer is old', async () => {
		// Arrange
		const { state, lookup } = source();
		const kept = cachedTakedowns(lookup, silentLogger);
		state.labels.push(takedownLabel(MARA));

		// Act
		const first = await kept([MARA]);
		state.labels.push(liftedLabel(MARA));
		const second = await kept([MARA]);

		// Assert
		expect([first, second, state.asked]).toEqual([TAKEDOWN, TAKEDOWN, 1]);
	});

	it('should keep the last answer, or none, while the labeler is down, and log that it is', async () => {
		// Arrange
		const { logger, notes } = writtenLog('warn');
		const { state, lookup } = source();
		const kept = cachedTakedowns(lookup, logger, 1);
		state.labels.push(takedownLabel(MARA));
		await kept([MARA]);
		await new Promise((resolve) => setTimeout(resolve, 5));
		state.down = true;

		// Act
		const stale = await kept([MARA]);
		// Once the failed refresh behind it is done.
		await new Promise((resolve) => setTimeout(resolve, 5));
		const after = await kept([MARA]);
		const never = await kept([SET]);

		// Assert
		expect([stale, after, never]).toEqual([TAKEDOWN, TAKEDOWN, null]);
		expect(notes()).toContainEqual(
			expect.objectContaining({ message: 'could not ask the moderation labeler about a page', subjects: SET })
		);
	});
});

describe('labelerName', () => {
	it("should name Bluesky's moderation service, and any other labeler by its DID", () => {
		expect(labelerName(TAKEDOWN)).toBe("Bluesky's moderation service");
		expect(labelerName({ ...TAKEDOWN, src: OTHER_LABELER })).toBe(OTHER_LABELER);
	});
});
