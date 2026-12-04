// Process entry point: start the API with the environment configuration, exit on start-up failure,
// shut down gracefully on SIGTERM/SIGINT. The start-up itself lives in start.js (tested).
import config from './config/env.js';
import { start } from './start.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

let app;
try {
  app = await start({ mongoUri: config.mongoUri, port: config.port, admin: config.admin });
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

let shuttingDown = false;

async function shutdown(signal) {
  // A second signal (e.g. Ctrl+C pressed twice) must not start a second close/disconnect.
  if (shuttingDown) {
    console.log(`${signal} received again, shutdown already in progress`);
    return;
  }
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);

  // Do not hang forever on connections that never close.
  setTimeout(() => {
    console.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  try {
    await app.stop();
    process.exit(0);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
