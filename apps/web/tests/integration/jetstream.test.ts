import { once } from 'node:events';
import { AtpAgent } from '@atproto/api';
import { mockNetworkUtilities, TestPds, TestPlc } from '@atproto/dev-env';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { type Jetstream, startJetstream } from '../../scripts/lib/jetstream.ts';

const NOTE = 'computer.localnetwork.test.note';

const OTHER = 'computer.localnetwork.test.other';

/** How long a write may take to come through: the PDS's sequencer took up to a second on a busy machine. */
const ARRIVES = { timeout: 10_000 };

let plc: TestPlc;

let pds: TestPds;

let agent: AtpAgent;

let jetstream: Jetstream;

beforeAll(async () => {
	plc = await TestPlc.create({});
	pds = await TestPds.create({ didPlcUrl: plc.url, inviteRequired: false });
	mockNetworkUtilities([pds]);
	agent = new AtpAgent({ service: pds.url });
	await agent.createAccount({ handle: 'ada.test', email: 'ada@example.test', password: 'ada-password' });
});

afterAll(async () => {
	await pds?.close();
	await plc?.close();
});

// A stand-in of its own for each test, so no consumer of an earlier one is still closing.
beforeEach(async () => {
	jetstream = await startJetstream({ pdsUrl: pds.url, plcUrl: plc.url });
});

afterEach(() => jetstream.close());

/** A consumer of `collection`, and the rkeys of the commits it has been sent, in order. */
async function subscribe(collection: string) {
	const socket = new WebSocket(`${jetstream.url}/subscribe?wantedCollections=${collection}`);
	const rkeys: string[] = [];

	socket.addEventListener('message', ({ data }) => rkeys.push(JSON.parse(String(data)).commit.rkey));
	await once(socket, 'open');

	return { socket, rkeys };
}

const write = (collection: string, rkey: string) =>
	agent.com.atproto.repo.putRecord({
		repo: agent.did!,
		collection,
		rkey,
		record: { $type: collection, createdAt: new Date().toISOString() },
		validate: false
	});

it('sends a consumer that reconnects without a cursor the writes made after it went, and none before', async () => {
	const witness = await subscribe(OTHER);

	// The stand-in reads the PDS from when it starts, which takes a moment.
	await vi.waitFor(async () => {
		await write(OTHER, 'ready');
		expect(witness.rkeys).toContain('ready');
	}, ARRIVES);

	const first = await subscribe(NOTE);
	await write(NOTE, 'before');
	await vi.waitFor(() => expect(first.rkeys).toEqual(['before']), ARRIVES);
	first.socket.close();
	await once(first.socket, 'close');

	await write(NOTE, 'between');
	await write(OTHER, 'marker');
	// Commits come through in order, so once the witness has the marker, the stand-in has had `between`.
	await vi.waitFor(() => expect(witness.rkeys).toContain('marker'), ARRIVES);

	const second = await subscribe(NOTE);
	await vi.waitFor(() => expect(second.rkeys).toEqual(['between']));
});
