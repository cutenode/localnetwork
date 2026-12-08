/**
 * Fills in what the HappyView project (happyview/) takes from the app and doesn't check in: our lexicons, with the
 * permission set pinned to production's root, and the taxonomy module. The happyview:* scripts and the deploy run this
 * before hpy reads the project, and `pnpm install` runs it so lint and knip see the same files.
 */
import { PRODUCTION_ROOT, PROJECT, writeProject } from './lib/happyview-project.ts';

writeProject(PROJECT, PRODUCTION_ROOT);
