import { parentPort } from 'node:worker_threads';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { startPostgres } from './pglite.ts';

// One worker slot's Postgres (pglite.setup.ts), served over TCP. The slot runs one test file at a time, but a finished
// file's process can still be shutting down while the next one connects, so it takes more than one connection.
const server = new PGLiteSocketServer({ db: await startPostgres(), port: 0, maxConnections: 8 });

await server.start();

parentPort?.postMessage(server.getServerConn());
