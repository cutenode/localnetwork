// `pnpm rename:network`, from the repository root. rename-network.ts says what it does.
import { renameNetwork } from './rename-network.ts';

renameNetwork(process.cwd(), (line) => process.stdout.write(`${line}\n`));
