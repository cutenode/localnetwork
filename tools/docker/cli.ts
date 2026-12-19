// `node tools/docker/cli.ts <image>...`: pulls each image as tools/docker/pull.ts does, a Docker Hub image from a mirror
// first. CI's pull-image action runs it before a step that runs an image with `docker run --pull=never`.
import { pullMissingImages } from './pull.ts';

await pullMissingImages(process.argv.slice(2));
