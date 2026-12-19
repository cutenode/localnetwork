// Pulls the HappyView, Postgres and Ryuk images scripts/lib/happyview.ts runs, for CI's jobs that start HappyView to
// run before their tests, so the tags live in one place.
import { pullImages } from './lib/happyview.ts';

await pullImages();
