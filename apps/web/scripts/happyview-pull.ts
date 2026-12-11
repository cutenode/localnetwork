// Pulls the HappyView and Postgres images scripts/lib/happyview.ts runs, for CI's jobs that start HappyView to run
// before their tests, so the tag lives in one place.
import { pullImages } from './lib/happyview.ts';

await pullImages();
