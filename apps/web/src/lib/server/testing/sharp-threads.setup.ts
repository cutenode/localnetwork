import sharp from 'sharp';

// sharp gives each image as many threads as the machine has cores, and every test worker draws at once: on CI's 4-core
// runners, three workers' threads crowded each other out and the link-preview tests ran 3 to 5 times as long as alone
// (LOC-1633). The workers are the parallelism here, so each one's sharp takes a single thread.
sharp.concurrency(1);
