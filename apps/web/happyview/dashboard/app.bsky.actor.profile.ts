import type { RecordEvent } from 'happyview:ctx';
import { keepProfile } from '../src/lib/record-scripts/bsky-profile';

export default function handle(input: RecordEvent) {
	return keepProfile(input);
}
