import { describe, expect, it } from 'internal.test';
import { userinputSpace } from '../env';
import { skipOnError } from './skip';
import { keepSpace } from './userinput-space';

const SPACE = 'at://did:plc:userinput/app.userinput.space/3kspace';

describe('keepSpace', () => {
	it('should keep the space bug reports post to, as written', () => {
		expect(keepSpace({ uri: SPACE }, SPACE)).toBe(true);
	});

	it('should skip any other space', () => {
		expect(keepSpace({ uri: 'at://did:plc:userinput/app.userinput.space/3kother' }, SPACE)).toBeNull();
	});

	it('should skip every space when none is configured', async () => {
		// Act: what the dashboard script does with an instance that has no USERINPUT_SPACE.
		const outcome = await skipOnError(SPACE, () => keepSpace({ uri: SPACE }, userinputSpace({})));

		// Assert
		expect(outcome).toBeNull();
	});
});
