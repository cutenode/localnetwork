// `internal.logging` for the TypeScript scripts FakeHappyView runs (vite.config.ts points the specifier here): every
// level goes to the FakeHappyView's `logs`, without the fields.
import { currentRun } from './run';

const write = (message: string) => {
	currentRun().logs.push(message);
};

export default { debug: write, info: write, warn: write, error: write };
