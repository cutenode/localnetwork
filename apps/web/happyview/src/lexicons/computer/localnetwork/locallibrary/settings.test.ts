import { describe, expect, it } from 'internal.test';
import { deliver, LONGEST_DID, longest, property } from '../../../../lib/record-testing';

const SETTINGS = 'computer.localnetwork.locallibrary.settings';

const record = { updatedAt: '2026-10-01T00:00:00.000Z', player: { quantize: 'on' } };

describe('locallibrary.settings record script', () => {
	it("should keep every account's record at the key self as written", async () => {
		expect((await deliver(SETTINGS, 'did:plc:anyone', 'self', record)).kept).toEqual({ $type: SETTINGS, ...record });
	});

	it('should skip one at any other key', async () => {
		expect((await deliver(SETTINGS, 'did:plc:anyone', 'other', record)).kept).toBeNull();
	});

	it('should remove a deleted one', async () => {
		// Arrange
		await deliver(SETTINGS, 'did:plc:gone', 'self', record);

		// Act
		const { kept } = await deliver(SETTINGS, 'did:plc:gone', 'self', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should keep the longest record its lexicon allows within the instruction limit', async () => {
		// Arrange: every setting the lexicon has, each at its 32 bytes.
		const settings = (names: string) => Object.fromEntries(names.split(' ').map((name) => [name, longest(32)]));

		const longestRecord = {
			player: settings(
				'onAirDisplay quantize autoCueLevel ejectLock sync playMode quantizeBeatValue hotCueAutoLoad needleLock ' +
					'jogMode autoCue masterTempo tempoRange vinylSpeedAdjust beatJumpBeatValue'
			),
			display: settings(
				'lcdBrightness language jogRingBrightness jogRingIndicator slipFlashing discSlotIllumination hotCueColor ' +
					'timeMode phaseMeter jogDisplayMode padButtonBrightness jogLcdBrightness waveformDivisions waveformDisplay ' +
					'overviewWaveformType waveformColor waveformCurrentPosition keyDisplayFormat'
			),
			mixer: settings(
				'channelFaderCurve crossfaderCurve headphonesPreEq headphonesMonoSplit beatFxQuantize micLowCut talkOverMode ' +
					'talkOverLevel midiChannel midiButtonType mixerDisplayBrightness mixerIndicatorBrightness channelFaderCurveLong'
			),
			updatedAt: '2026-10-01T00:00:00.000Z'
		};

		// Act
		const { kept } = await deliver(SETTINGS, LONGEST_DID, 'self', longestRecord);

		// Assert
		expect(kept).toEqual({ $type: SETTINGS, ...longestRecord });
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			521,
			SETTINGS,
			() => record,
			{ authors: ['did:plc:ada', 'did:plc:bea'], rkeys: ['self', 'self', '3kother'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
