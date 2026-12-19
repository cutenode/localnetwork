// Pulls the image the stories' browser runs in (.storybook/screens-browser.ts), for CI's jobs that run stories to run
// before their tests, so a dropped download is tried again here instead of failing the stories' setup (LOC-1479).
import { BROWSER_PLATFORM, browserImage } from '../.storybook/screens-browser.ts';
import { pullMissingImages } from '../../../tools/docker/pull.ts';

await pullMissingImages([browserImage().image], { platform: BROWSER_PLATFORM });
